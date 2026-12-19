import crypto from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ after: [] as Array<() => Promise<void>>, process: vi.fn(async () => ({ received: 1, stored: 1, skipped: 0 })) }))

vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (cb: () => Promise<void>) => h.after.push(cb),
}))
vi.mock('@/lib/channels/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/instagram/process', () => ({ processInstagramWebhook: h.process }))

import { GET, POST } from './route'

const SECRET = 'test-meta-app-secret' // o mesmo do vitest.config (META_APP_SECRET)
const sign = (b: string) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(b).digest('hex')

beforeEach(() => {
  h.after.length = 0
  h.process.mockClear()
  process.env.INSTAGRAM_VERIFY_TOKEN = 'verifica'
  delete process.env.INSTAGRAM_APP_SECRET
})

describe('GET /api/instagram/webhook', () => {
  it('devolve o challenge com o token certo', async () => {
    const res = await GET(new Request('https://app/api/instagram/webhook?hub.mode=subscribe&hub.challenge=123&hub.verify_token=verifica'))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('123')
  })

  it('403 com token errado ou sem token configurado; 400 sem parâmetros', async () => {
    expect((await GET(new Request('https://app/x?hub.mode=subscribe&hub.challenge=1&hub.verify_token=errado'))).status).toBe(403)
    delete process.env.INSTAGRAM_VERIFY_TOKEN
    expect((await GET(new Request('https://app/x?hub.mode=subscribe&hub.challenge=1&hub.verify_token=verifica'))).status).toBe(403)
    expect((await GET(new Request('https://app/x'))).status).toBe(400)
  })
})

describe('POST /api/instagram/webhook', () => {
  const body = JSON.stringify({ object: 'instagram', entry: [] })

  it('assinatura válida: responde 200 e processa depois da resposta', async () => {
    const res = await POST(new Request('https://app/x', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }))
    expect(res.status).toBe(200)
    expect(h.process).not.toHaveBeenCalled()
    await h.after[0]()
    expect(h.process).toHaveBeenCalledWith({}, { object: 'instagram', entry: [] })
  })

  it('assinatura inválida: 401 e nada é processado', async () => {
    const res = await POST(new Request('https://app/x', { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=00' } }))
    expect(res.status).toBe(401)
    expect(h.after).toHaveLength(0)
  })

  it('JSON inválido com assinatura certa: 400', async () => {
    const bad = '{oops'
    const res = await POST(new Request('https://app/x', { method: 'POST', body: bad, headers: { 'x-hub-signature-256': sign(bad) } }))
    expect(res.status).toBe(400)
  })
})
