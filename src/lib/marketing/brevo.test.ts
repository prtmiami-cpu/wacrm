import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { allowed, authenticatedDomains, authorized, brevoTransport, receive } from './brevo'
import { letter, classify } from './mail'
import { ticket, mac } from './core'
import { POST } from '@/app/api/marketing/brevo/route'
import type { SupabaseClient } from '@supabase/supabase-js'

const id = crypto.randomUUID(),
  account = crypto.randomUUID(),
  host = 'news.example.invalid'
const sender = {
  id: crypto.randomUUID(),
  host,
  account_id: account,
  email_provider: 'brevo',
  sender_local: 'newsletter',
  sending_enabled: true,
  contract_approved: true,
  technical_approved: true,
  reputation_checked_at: new Date().toISOString(),
  daily_limit: 50,
  status: 'verified',
  checked_at: new Date().toISOString(),
}
const mail = letter(
  { id, permission_id: crypto.randomUUID(), mail_kind: 'welcome' },
  host,
  'test@example.invalid',
  'https://example.invalid',
  'Hello',
  false,
  []
)
const request = vi.fn()
const secret = crypto.randomUUID()
beforeEach(() => {
  vi.stubGlobal('fetch', request)
  vi.stubEnv('BREVO_API_KEY', crypto.randomUUID())
  vi.stubEnv('BREVO_WEBHOOK_SECRET', secret)
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://example.invalid')
  vi.stubEnv('MARKETING_SEND_ENABLED', undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

test('RF-MKT-007 network stays off unless explicitly enabled globally and for the account', async () => {
  for (const flag of [undefined, 'false', 'TRUE', '1']) {
    vi.stubEnv('MARKETING_SEND_ENABLED', flag)
    await expect(brevoTransport(sender).send(mail)).rejects.toThrow()
  }
  vi.stubEnv('MARKETING_SEND_ENABLED', 'true')
  for (const patch of [
    { contract_approved: false },
    { technical_approved: false },
    { sending_enabled: false },
    { email_provider: null },
    { reputation_checked_at: null },
    { status: 'paused' },
    { checked_at: '2000-01-01' },
  ]) {
    expect(allowed({ ...sender, ...patch })).toBe(false)
  }
  await expect(
    brevoTransport(sender).send({ ...mail, from: 'other@example.invalid' })
  ).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
})
test('RF-MKT-007 accepts only verified authenticated domains', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      domains: [
        { domain_name: host, verified: true, authenticated: true },
        { domain_name: 'other.invalid', verified: true, authenticated: false },
      ],
    })
  )
  expect([...(await authenticatedDomains())]).toEqual([host])
})
test('RF-MKT-008 API receipt, one-click, quota and ambiguous responses', async () => {
  vi.stubEnv('MARKETING_SEND_ENABLED', 'true')
  const transport = brevoTransport(sender)
  request.mockResolvedValueOnce(
    Response.json({ messageId: '<id@example.invalid>' }, { status: 201 })
  )
  expect(await transport.send(mail)).toBe('id@example.invalid')
  expect(request.mock.calls[0][0]).toBe('https://api.brevo.com/v3/smtp/email')
  const payload = JSON.parse(request.mock.calls[0][1].body)
  expect(payload.sender.email).toBe('newsletter@' + host)
  expect(payload.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  expect(payload.headers['X-Mailin-custom']).toBe(ticket('brevo', id))
  for (const [code, reason] of [
    [429, 'quota'],
    [403, 'auth'],
    [503, 'ambiguous'],
    [408, 'ambiguous'],
  ] as const) {
    request.mockResolvedValueOnce(new Response(null, { status: code }))
    expect(await transport.send(mail).catch((e) => classify(e, 1).reason)).toBe(reason)
  }
})
test('RF-MKT-011 rejects unauthorized, oversized and malformed callbacks', async () => {
  const invoke = (body: string, token = '') =>
    POST(
      new Request('https://example.invalid', {
        method: 'POST',
        body,
        headers: { authorization: 'Bearer ' + token },
      })
    )
  expect(authorized(null)).toBe(false)
  expect((await invoke('{}', crypto.randomUUID())).status).toBe(401)
  expect((await invoke('x'.repeat(65537), secret)).status).toBe(413)
  expect((await invoke('[]', secret)).status).toBe(400)
})
test('RF-MKT-010/011 authenticated events derive tenant and recipient from reservation, even when disabled', async () => {
  const rpc = vi.fn(async () => ({ data: true, error: null }))
  const eq = vi.fn(() => ({
    maybeSingle: async () => ({ data: { id, account_id: account, brevo_message_id: null } }),
  }))
  const db = { from: () => ({ select: () => ({ eq }) }), rpc } as unknown as SupabaseClient
  const event = {
    'message-id': '<receipt>',
    email: mail.to,
    'X-Mailin-custom': ticket('brevo', id),
    ts_event: 1700000000,
    account_id: crypto.randomUUID(),
  }
  for (const [name, kind] of Object.entries({
    delivered: 'delivered',
    opened: 'open',
    click: 'click',
    hard_bounce: 'hard_bounce',
    soft_bounce: 'soft_bounce',
    spam: 'complaint',
    unsubscribed: 'unsubscribe',
  })) {
    await receive(db, { ...event, event: name })
    expect(eq).toHaveBeenLastCalledWith('id', id)
    expect(rpc).toHaveBeenLastCalledWith(
      'mkt_brevo_event',
      expect.objectContaining({
        kind_in: kind,
        recipient: mac(account, 'email', mail.to),
        target: id,
      })
    )
  }
  await receive(db, { ...event, event: 'unsubscribed', 'X-Mailin-custom': undefined })
  expect(eq).toHaveBeenLastCalledWith('brevo_message_id', 'receipt')
  expect(rpc.mock.calls.at(-1)).toEqual(rpc.mock.calls.at(-2))
  expect(await receive(db, { ...event, event: 'unsupported' })).toBe(false)
  expect(request).not.toHaveBeenCalled()
})
