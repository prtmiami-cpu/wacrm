import { beforeEach, expect, it, vi } from 'vitest'
import { requireRole as role } from '@/lib/auth/account'
import { GET as history } from '@/app/api/marketing/contacts/[contactId]/events/route'
import { GET as report } from '@/app/api/marketing/reports/route'
import { POST as publish } from '@/app/api/marketing/assets/[assetId]/publish/route'
import { POST as createForm } from '@/app/api/marketing/assets/route'
import { POST as domain } from '@/app/api/marketing/domains/route'
import { POST as privacy } from '@/app/api/marketing/privacy/requests/route'

const { createClient, rpc, from, authenticatedDomains } = vi.hoisted(() => ({
  createClient: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  authenticatedDomains: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient }))
vi.mock(import('@/lib/auth/account'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, requireRole: vi.fn(actual.requireRole) }
})
function session(accountRole: 'owner' | 'admin' | 'viewer' | null) {
  createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: accountRole ? { id: 'actor' } : null } }) },
    from: (table: string) => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: async () => ({
        data:
          table === 'profiles'
            ? { account_id: 'tenant', account_role: accountRole }
            : { id: 'tenant', name: 'Tenant' },
      }),
    }),
  })
}
vi.mock('@/lib/channels/admin-client', () => ({ supabaseAdmin: () => ({ rpc, from }) }))
vi.mock('@/lib/marketing/brevo', () => ({ authenticatedDomains }))
const id = '22222222-2222-4222-8222-222222222222'
const origin = 'https://crm.example.org'
function post(body: unknown, source = origin, mime = 'application/json; charset=utf-8') {
  return new Request(origin, {
    method: 'POST',
    headers: { origin: source, 'content-type': mime },
    body: JSON.stringify(body),
  })
}
const query = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
  update: vi.fn().mockReturnThis(),
  single: vi.fn(),
  count: 2,
  data: [{ kind: 'conversion', token_hash: 'private' }],
}
beforeEach(() => {
  vi.clearAllMocks()
  session('owner')
  rpc.mockResolvedValue({ data: true })
  from.mockReturnValue(query)
})
it('scopes contact history and rejects invalid IDs', async () => {
  const events = (contactId: string) =>
    history(new Request(origin), { params: Promise.resolve({ contactId }) })
  expect((await events('invalid')).status).toBe(404)
  expect(from).not.toHaveBeenCalled()
  expect((await events(id)).status).toBe(200)
  expect(role).toHaveBeenCalledWith('viewer')
  expect(query.eq).toHaveBeenCalledWith('account_id', 'tenant')
  expect(query.eq).toHaveBeenCalledWith('contact_id', id)
  expect(query.limit).toHaveBeenCalledWith(50)
})
it('limits each report total to the viewer account', async () => {
  expect(await (await report()).json()).toEqual({
    accepted: 2,
    queued: 2,
    failed: 2,
    unknown: 2,
    blocked: 2,
  })
  expect(
    query.eq.mock.calls.filter(([field, value]) => field === 'account_id' && value === 'tenant')
  ).toHaveLength(5)
  expect(role).toHaveBeenCalledWith('viewer')
})
it('rejects foreign origins, non JSON and malformed form data', async () => {
  expect((await createForm(post({}, 'https://other.example.org'))).status).toBe(403)
  expect((await createForm(post({}, origin, 'text/plain'))).status).toBe(403)
  expect((await createForm(post([]))).status).toBe(422)
  expect(role).not.toHaveBeenCalled()
  expect((await createForm(post({}))).status).toBe(422)
  expect(from).not.toHaveBeenCalled()
})
it('checks billing before publishing with the authenticated actor', async () => {
  const action = () =>
    publish(post({ actor: 'other' }), { params: Promise.resolve({ assetId: id }) })
  rpc.mockResolvedValueOnce({ data: false })
  expect((await action()).status).toBe(403)
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(rpc).toHaveBeenCalledWith('mkt_writable', { a: 'tenant' })
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: 'offer' })
  expect((await (await action()).json()).url).toBe(origin + '/f/offer')
  expect(role).toHaveBeenCalledWith('admin')
  expect(rpc).toHaveBeenLastCalledWith('mkt_publish', { a: 'tenant', asset: id, actor: 'actor' })
})
it('preserves a paused sender when authenticating its domain', async () => {
  query.maybeSingle.mockResolvedValue({ data: { id, status: 'paused', email_provider: 'brevo' } })
  authenticatedDomains.mockResolvedValue(new Set(['mail.example.org']))
  query.single.mockResolvedValue({ data: { status: 'paused' } })
  expect((await domain(post({ host: 'MAIL.example.org' }))).status).toBe(200)
  expect(query.update).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'paused', diagnostics: { Brevo: true } })
  )
  expect(query.eq).toHaveBeenCalledWith('account_id', 'tenant')
})
it('keeps verified privacy exports available to owners without billing and excludes secrets', async () => {
  const body = { action: 'export', protocol: 'reference', contact: id, verified: true }
  session('admin')
  expect((await privacy(post(body))).status).toBe(403)
  expect(from).not.toHaveBeenCalled()
  session('owner')
  expect((await (await privacy(post(body))).json()).contacts).toEqual([{ kind: 'conversion' }])
  expect(role).toHaveBeenCalledWith('owner')
  expect(rpc).not.toHaveBeenCalled()
})

it('returns 401 without a session before accessing reports', async () => {
  session(null)
  expect((await report()).status).toBe(401)
  expect(from).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})

it('rejects a viewer before the admin billing check or publication', async () => {
  session('viewer')
  const response = await publish(post({}), { params: Promise.resolve({ assetId: id }) })
  expect(response.status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})

it('returns no events for a foreign contact even when the viewer knows its ID', async () => {
  session('viewer')
  const rows = [
    { account_id: 'other', contact_id: id, kind: 'conversion' },
    { account_id: 'tenant', contact_id: crypto.randomUUID(), kind: 'confirm' },
  ]
  from.mockImplementationOnce(() => {
    let matches = rows
    return {
      select: vi.fn().mockReturnThis(),
      eq(field: 'account_id' | 'contact_id', value: string) {
        matches = matches.filter((row) => row[field] === value)
        return this
      },
      order: vi.fn().mockReturnThis(),
      limit: () => ({ data: matches }),
    }
  })
  const response = await history(new Request(origin), {
    params: Promise.resolve({ contactId: id }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual([])
})

it('returns 404 for an asset outside the authenticated account and 409 for other conflicts', async () => {
  session('admin')
  const action = () =>
    publish(post({ accountId: 'other' }), { params: Promise.resolve({ assetId: id }) })
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ error: { code: 'P0002' } })
  expect((await action()).status).toBe(404)
  expect(rpc).toHaveBeenLastCalledWith('mkt_publish', { a: 'tenant', asset: id, actor: 'actor' })
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ error: { code: '23505' } })
  expect((await action()).status).toBe(409)
})
