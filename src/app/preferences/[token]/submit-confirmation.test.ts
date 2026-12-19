import { afterEach, expect, it, vi } from 'vitest'
import { submitConfirmation } from './submit-confirmation'
import { POST } from '@/app/api/marketing/preferences/[token]/route'
import { ticket } from '@/lib/marketing/core'

const rpc = vi.hoisted(() => vi.fn().mockResolvedValue({ data: true }))
vi.mock('@/lib/channels/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))
afterEach(() => vi.unstubAllGlobals())

it('posts once without disclosing the link or following redirects', async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', send)
  expect(await submitConfirmation('example')).toBe('success')
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith('/api/marketing/preferences/example', {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  })
})

it.each([403, 410, 503, 0])('reports failure without retrying (%i)', async (status) => {
  const send = vi.fn()
  if (status) send.mockResolvedValue(new Response(null, { status }))
  else send.mockRejectedValue(new TypeError())
  vi.stubGlobal('fetch', send)
  expect(await submitConfirmation('example')).toBe(status === 410 ? 'invalid' : 'error')
  expect(send).toHaveBeenCalledTimes(1)
})

it('only confirms a signed request with the matching origin', async () => {
  const token = ticket('confirm', crypto.randomUUID())
  const submit = (origin: string) =>
    POST(new Request('https://crm.example.org/api/marketing/preferences/' + token, {
      method: 'POST', headers: { origin },
    }), { params: Promise.resolve({ token }) })
  expect((await submit('null')).status).toBe(403)
  expect((await submit('https://other.example.org')).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
  expect((await submit('https://crm.example.org')).status).toBe(200)
  expect(rpc).toHaveBeenCalledTimes(1)
})
