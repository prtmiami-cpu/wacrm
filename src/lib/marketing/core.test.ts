import { test, expect, vi } from 'vitest'
import { fieldsFor, ticket, verify, allowedLink, attribution, mac } from './core'
import { permitted, validHost } from './domains'
import { classify, letter, parseReport, type EmailTransport } from './mail'
const id = crypto.randomUUID(),
  host = 'news.example.invalid'
test('RF-MKT-002 validates the published option set', () => {
  const fields = [{ id, field_type: 'select', field_name: 'Cidade', field_options: ['Santos'] }]
  expect(fieldsFor(fields, { [id]: 'Santos' })).toEqual({ [id]: 'Santos' })
  expect(fieldsFor(fields, { [id]: 'Outra' })).toBeNull()
  expect(fieldsFor(fields, { bad: 'Santos' })).toBeNull()
})
test('RF-MKT-003/005 analytics require consent and reject personal identifiers', () => {
  const data = { utm_source: 'busca', utm_term: 'a@example.invalid', other: '123' }
  expect(attribution(data, false)).toEqual({})
  expect(attribution(data, true)).toEqual({ utm_source: 'busca' })
})
test('RF-MKT-006 and 010 bind proof to purpose and reject tampering', () => {
  const proof = ticket('confirm', id)
  expect(verify('confirm', proof)).toBe(id)
  expect(verify('confirm', proof + 'x')).toBeNull()
  expect(verify('unsubscribe', proof)).toBeNull()
})
test('RF-MKT-007 forbids release by DNS alone', () => {
  expect(validHost(host)).toBe(true)
  expect(validHost('localhost')).toBe(false)
  expect(permitted(id, host, { ...process.env, MARKETING_CONTRACT_APPROVED: 'false' })).toBe(false)
})
test('RF-MKT-008 simulated inbox receives purpose-bound links and one-click opt-out', async () => {
  const send = vi.fn(async (m: { messageId: string }) => m.messageId)
  const transport: EmailTransport = { send }
  const d = { id, permission_id: id, mail_kind: 'confirm' }
  const first = letter(
    d,
    host,
    'lead@example.invalid',
    'https://example.invalid',
    'Obrigado',
    false,
    []
  )
  expect(first.text).toContain(ticket('confirm', id))
  expect(first.html).not.toContain('/t/o/')
  const second = letter(
    { ...d, mail_kind: 'welcome' },
    host,
    'lead@example.invalid',
    'https://example.invalid',
    'Obrigado',
    true,
    []
  )
  await transport.send(first)
  await transport.send(second)
  expect(send).toHaveBeenCalledTimes(2)
  expect(second.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  expect(second.html).toContain('/t/o/')
  expect(allowedLink('https://example.invalid@evil.invalid/', ['example.invalid'])).toBeNull()
  expect(allowedLink('https://evil.invalid/', ['example.invalid'])).toBeNull()
})
test('RF-MKT-011 uses VERP and DSN identifiers with safe retry handling', () => {
  const key = mac('return', id)
  const raw =
    'Message-ID: <dsn@example.invalid>\nTo: b+' +
    key +
    '@' +
    host +
    '\nContent-Type: message/delivery-status\nStatus: 5.1.1'
  expect(parseReport(raw, host)?.reason).toBe('hard_bounce')
  expect(parseReport(raw.replace('5.1.1', '4.2.1'), host)?.reason).toBe('soft_bounce')
  expect(parseReport(raw, 'other.invalid')).toBeNull()
  expect(classify({ responseCode: 451 }, 1).status).toBe('queued')
  expect(classify({ responseCode: 550, response: 'hourly rate limit' }, 1).delay).toBe(60)
  expect(classify({ responseCode: 550, response: '5.1.1' }, 1).reason).toBe('hard_bounce')
  expect(classify({ code: 'ETIMEDOUT' }, 1).status).toBe('unknown')
})
