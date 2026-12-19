import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeAdmin } from '../fake-admin.test-helper'

const ACC = '11111111-1111-4111-8111-111111111111'
const h = vi.hoisted(() => ({ admin: null as unknown }))

vi.mock('@/lib/billing/admin-client', () => ({ supabaseAdmin: () => h.admin }))

import { POST } from './route'

let admin: ReturnType<typeof createFakeAdmin>

beforeEach(() => {
  process.env.ASAAS_WEBHOOK_TOKEN = 'whsec'
  admin = createFakeAdmin({
    accounts: [
      { id: ACC, plan_status: 'trialing', past_due_since: null, asaas_subscription_id: 'sub_1' },
    ],
    billing_events: [],
  })
  h.admin = admin
})

function post(body: unknown, token = 'whsec') {
  return POST(
    new Request('https://x/api/billing/webhook', {
      method: 'POST',
      headers: { 'asaas-access-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

const paid = (id = 'evt_1', subscription = 'sub_1') => ({
  id,
  event: 'PAYMENT_RECEIVED',
  payment: { id: 'pay_1', subscription, externalReference: ACC },
})

describe('POST /api/billing/webhook', () => {
  it('rejects a wrong token', async () => {
    const res = await post(paid(), 'nope')
    expect(res.status).toBe(401)
    expect(admin.tables.billing_events).toHaveLength(0)
  })

  it('returns 503 when the token is not configured', async () => {
    delete process.env.ASAAS_WEBHOOK_TOKEN
    expect((await post(paid())).status).toBe(503)
  })

  it('rejects a payload without an event id', async () => {
    expect((await post({ event: 'PAYMENT_RECEIVED' })).status).toBe(400)
  })

  it('activates the account on payment and logs the event', async () => {
    const res = await post(paid())
    expect(res.status).toBe(200)
    expect(admin.tables.accounts[0].plan_status).toBe('active')
    expect(admin.tables.billing_events[0]).toMatchObject({ id: 'evt_1', account_id: ACC })
  })

  it('applies a redelivered event only once', async () => {
    await post({ id: 'evt_o', event: 'PAYMENT_OVERDUE', payment: { subscription: 'sub_1' } })
    const since = admin.tables.accounts[0].past_due_since
    admin.tables.accounts[0].past_due_since = '2026-01-01T00:00:00.000Z'
    const res = await post({ id: 'evt_o', event: 'PAYMENT_OVERDUE', payment: { subscription: 'sub_1' } })
    expect(await res.json()).toMatchObject({ duplicate: true })
    expect(since).toBeTruthy()
    expect(admin.tables.accounts[0].past_due_since).toBe('2026-01-01T00:00:00.000Z')
  })

  it('falls back to externalReference to find the account', async () => {
    admin.tables.accounts[0].asaas_subscription_id = null
    await post(paid('evt_2', 'sub_new'))
    expect(admin.tables.accounts[0].plan_status).toBe('active')
  })

  it('acknowledges events for unknown accounts without changing anything', async () => {
    const res = await post({ id: 'evt_3', event: 'PAYMENT_RECEIVED', payment: { subscription: 'sub_x' } })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: 'unknown_account' })
    expect(admin.tables.accounts[0].plan_status).toBe('trialing')
  })

  it('removes the event and returns 500 when the update fails, so Asaas retries', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    admin.failures['accounts.update'] = { code: 'XX000', message: 'boom' }
    const res = await post(paid())
    expect(res.status).toBe(500)
    expect(admin.tables.billing_events).toHaveLength(0)
  })
})
