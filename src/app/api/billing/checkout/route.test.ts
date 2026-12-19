import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeAdmin } from '../fake-admin.test-helper'

const h = vi.hoisted(() => ({
  role: 'admin' as string,
  admin: null as unknown,
  calls: [] as { url: string; method: string; body: unknown }[],
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async (min: string) => {
    const rank: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }
    if (rank[h.role] < rank[min]) {
      const err = new Error('forbidden') as Error & { status: number }
      err.status = 403
      throw err
    }
    return { userId: 'user-1', accountId: 'acc-1', role: h.role, supabase: {} }
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: 'auth' }, { status: err.status ?? 500 }),
  ),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: { limit: 30, windowMs: 60_000 } },
}))
vi.mock('@/lib/billing/admin-client', () => ({ supabaseAdmin: () => h.admin }))

import { POST } from './route'

let admin: ReturnType<typeof createFakeAdmin>
const CPF = '529.982.247-25'

beforeEach(() => {
  h.role = 'admin'
  h.calls = []
  process.env.ASAAS_API_KEY = 'test-key-not-real'
  delete process.env.ASAAS_API_URL
  admin = createFakeAdmin({
    accounts: [
      {
        id: 'acc-1',
        name: 'Loja',
        plan_status: 'trialing',
        asaas_customer_id: null,
        asaas_subscription_id: null,
      },
    ],
  })
  h.admin = admin
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : undefined
      h.calls.push({ url, method: init.method ?? 'GET', body })
      if (url.endsWith('/customers')) return Response.json({ id: 'cus_1' })
      if (url.endsWith('/subscriptions')) return Response.json({ id: 'sub_1' })
      if (url.includes('/payments')) {
        return Response.json({ data: [{ id: 'pay_1', status: 'PENDING', invoiceUrl: 'https://pay/1' }] })
      }
      return Response.json({ id: 'ok' })
    }),
  )
})

function post(body: unknown) {
  return POST(new Request('https://x/api/billing/checkout', { method: 'POST', body: JSON.stringify(body) }))
}

describe('POST /api/billing/checkout', () => {
  it('refuses agents (billing is admin-only, RF10)', async () => {
    h.role = 'agent'
    const res = await post({ planId: 'essencial', method: 'PIX', taxId: CPF })
    expect(res.status).toBe(403)
    expect(h.calls).toHaveLength(0)
  })

  it('validates plan, method and CPF/CNPJ', async () => {
    expect((await post({ planId: 'x', method: 'PIX', taxId: CPF })).status).toBe(400)
    expect((await post({ planId: 'essencial', method: 'BOLETO', taxId: CPF })).status).toBe(400)
    expect((await post({ planId: 'essencial', method: 'PIX', taxId: '123' })).status).toBe(400)
  })

  it('returns 503 without an Asaas key', async () => {
    delete process.env.ASAAS_API_KEY
    expect((await post({ planId: 'essencial', method: 'PIX', taxId: CPF })).status).toBe(503)
  })

  it('creates customer and subscription on the sandbox and returns the invoice', async () => {
    const res = await post({ planId: 'profissional', method: 'CREDIT_CARD', taxId: CPF })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ invoiceUrl: 'https://pay/1' })
    expect(h.calls.every((c) => c.url.startsWith('https://api-sandbox.asaas.com/v3'))).toBe(true)
    const sub = h.calls.find((c) => c.url.endsWith('/subscriptions'))!
    expect(sub.body).toMatchObject({ customer: 'cus_1', billingType: 'CREDIT_CARD', value: 197, externalReference: 'acc-1' })
    expect(admin.tables.accounts[0]).toMatchObject({
      asaas_customer_id: 'cus_1',
      asaas_subscription_id: 'sub_1',
      plan_id: 'profissional',
      billing_method: 'CREDIT_CARD',
      // Access changes only when the webhook confirms payment.
      plan_status: 'trialing',
    })
  })

  it('changes the plan on the existing subscription instead of opening another', async () => {
    Object.assign(admin.tables.accounts[0], {
      plan_status: 'active',
      asaas_customer_id: 'cus_1',
      asaas_subscription_id: 'sub_1',
    })
    await post({ planId: 'essencial', method: 'PIX', taxId: CPF })
    expect(h.calls.some((c) => c.url.endsWith('/subscriptions') && c.method === 'POST')).toBe(false)
    const upd = h.calls.find((c) => c.url.endsWith('/subscriptions/sub_1'))!
    expect(upd.body).toMatchObject({ billingType: 'PIX', value: 97, updatePendingPayments: true })
  })

  it('opens a new subscription after a cancellation', async () => {
    Object.assign(admin.tables.accounts[0], {
      plan_status: 'canceled',
      asaas_customer_id: 'cus_1',
      asaas_subscription_id: 'sub_old',
    })
    await post({ planId: 'essencial', method: 'PIX', taxId: CPF })
    expect(admin.tables.accounts[0].asaas_subscription_id).toBe('sub_1')
  })

  it('maps an Asaas failure to 502', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errors: [] }, { status: 400 })))
    expect((await post({ planId: 'essencial', method: 'PIX', taxId: CPF })).status).toBe(502)
  })
})
