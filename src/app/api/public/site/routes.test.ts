import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from '@/lib/channels/test-db'

// Testes de ponta a ponta das rotas públicas do site (RF12) com o banco em
// memória no lugar do Supabase.
let db: FakeDb
vi.mock('@/lib/channels/admin-client', () => ({ supabaseAdmin: () => db.client }))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn(async () => {}) }))

import { POST as formPOST } from './[key]/form/route'
import { GET as chatGET, POST as chatPOST } from './[key]/chat/route'
import { GET as configGET } from './[key]/route'
import { sendChannelMessage } from '@/lib/channels/send'

const KEY = 'site_abcdefghijklmnopqrstuv'
const KEY_B = 'site_BBBBBBBBBBBBBBBBBBBBBB'
let ip = 0

function seed() {
  db = createFakeDb({
    site_channels: [
      { id: 's1', account_id: 'A', created_by: 'ua', name: 'Loja', public_key: KEY, allowed_origins: ['https://loja.com.br'], form_enabled: true, chat_enabled: true, welcome_message: 'Oi!' },
      { id: 's2', account_id: 'B', created_by: 'ub', name: 'Outra', public_key: KEY_B, allowed_origins: [], form_enabled: false, chat_enabled: true, welcome_message: null },
    ],
    contacts: [{ id: 'wa1', account_id: 'A', phone: '5511999990000', name: 'Bia' }],
    conversations: [{ id: 'conv-wa', account_id: 'A', contact_id: 'wa1', channel: 'whatsapp', status: 'open', created_at: '2026-01-01' }],
  })
}

function req(method: string, body?: unknown, headers: Record<string, string> = {}, url = 'https://app/x') {
  ip += 1 // cada pedido de um IP diferente, para o limite não interferir
  return new Request(url, {
    method,
    headers: {
      origin: 'https://loja.com.br',
      'content-type': 'application/json',
      accept: 'application/json',
      'x-real-ip': `10.0.0.${ip}`,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
const params = (key = KEY) => ({ params: Promise.resolve({ key }) })

beforeEach(seed)

describe('formulário do site', () => {
  it('lead novo: cria contato e conversa no canal formulário', async () => {
    const res = await formPOST(req('POST', { nome: 'Caio', email: 'caio@x.com', mensagem: 'Quero orçamento' }), params())
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('https://loja.com.br')
    const contact = db.tables.contacts.find((c) => c.email === 'caio@x.com')
    expect(contact).toMatchObject({ account_id: 'A', name: 'Caio', user_id: 'ua' })
    const conv = db.tables.conversations.find((c) => c.contact_id === contact!.id)
    expect(conv).toMatchObject({ channel: 'form', unread_count: 1 })
    expect(db.tables.messages.at(-1)!.content_text).toContain('Quero orçamento')
    expect(db.tables.form_submissions).toHaveLength(1)
  })

  it('lead conhecido pelo telefone: sem duplicar, cai na conversa que já existe', async () => {
    const res = await formPOST(req('POST', { name: 'Beatriz', phone: '+55 (11) 99999-0000' }), params())
    expect(res.status).toBe(200)
    expect(db.tables.contacts).toHaveLength(1)
    expect(db.tables.conversations).toHaveLength(1)
    expect(db.tables.messages[0]).toMatchObject({ conversation_id: 'conv-wa', sender_type: 'customer' })
  })

  it('aceita formulário HTML comum e volta para a página', async () => {
    ip += 1
    const form = new URLSearchParams({ nome: 'Ana', email: 'ana@x.com', page_url: 'https://loja.com.br/contato' })
    const res = await formPOST(
      new Request('https://app/x', {
        method: 'POST',
        headers: { origin: 'https://loja.com.br', 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': `10.1.0.${ip}` },
        body: form.toString(),
      }),
      params(),
    )
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('https://loja.com.br/contato?enviado=1')
  })

  it('recusa origem fora da lista, chave inexistente, formulário desligado e dados inválidos', async () => {
    expect((await formPOST(req('POST', { email: 'a@b.com' }, { origin: 'https://evil.com' }), params())).status).toBe(403)
    expect((await formPOST(req('POST', { email: 'a@b.com' }), params('site_naoexisteaaaaaaaaaaaaa'))).status).toBe(404)
    expect((await formPOST(req('POST', { email: 'a@b.com' }), params(KEY_B))).status).toBe(403)
    expect((await formPOST(req('POST', { nome: 'sem contato' }), params())).status).toBe(400)
    expect(db.tables.form_submissions ?? []).toHaveLength(0)
  })

  it('robô (campo-isca) recebe ok mas nada é gravado', async () => {
    const res = await formPOST(req('POST', { email: 'bot@x.com', website: 'http://spam' }), params())
    expect(res.status).toBe(200)
    expect(db.tables.contacts).toHaveLength(1)
  })

  it('limita envios repetidos do mesmo IP', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) {
      const r = await formPOST(
        new Request('https://app/x', {
          method: 'POST',
          headers: { origin: 'https://loja.com.br', 'content-type': 'application/json', accept: 'application/json', 'x-real-ip': '9.9.9.9' },
          body: JSON.stringify({ email: `p${i}@x.com` }),
        }),
        params(),
      )
      statuses.push(r.status)
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0)
  })
})

describe('chat do site', () => {
  it('config pública mostra só o necessário', async () => {
    const res = await configGET(req('GET'), params())
    expect(await res.json()).toEqual({ name: 'Loja', form_enabled: true, chat_enabled: true, welcome_message: 'Oi!' })
  })

  it('visitante abre o chat, escreve, a equipe responde e o visitante recebe', async () => {
    const start = await chatPOST(req('POST', { action: 'start', name: 'Davi', email: 'davi@x.com' }), params())
    expect(start.status).toBe(201)
    const { token } = await start.json()
    expect(typeof token).toBe('string')
    // o banco guarda só o hash
    expect(db.tables.webchat_sessions[0].token_hash).not.toBe(token)
    expect(db.tables.contacts).toHaveLength(1)
    expect(db.tables.conversations.some((c) => c.channel === 'webchat')).toBe(false)
    const sent = await chatPOST(req('POST', { text: 'Tem entrega?', client_id: 'abcdefgh1' }, { 'x-visitor-token': token }), params())
    expect(sent.status).toBe(200)
    const conv = db.tables.conversations.find((c) => c.channel === 'webchat')!
    expect(conv.account_id).toBe('A')

    // reenvio com o mesmo client_id não duplica
    await chatPOST(req('POST', { text: 'Tem entrega?', client_id: 'abcdefgh1' }, { 'x-visitor-token': token }), params())
    expect(db.tables.messages.filter((m) => m.conversation_id === conv.id)).toHaveLength(1)
    expect(conv.unread_count).toBe(1)

    await sendChannelMessage(db.client, 'A', {
      conversationId: conv.id as string,
      channel: 'webchat',
      messageType: 'text',
      contentText: 'Temos sim!',
    })

    const poll = await chatGET(req('GET', undefined, { 'x-visitor-token': token }), params())
    const { messages } = await poll.json()
    expect(messages.map((m: { from: string; text: string }) => [m.from, m.text])).toEqual([
      ['visitor', 'Tem entrega?'],
      ['team', 'Temos sim!'],
    ])
    expect(Object.keys(messages[0]).sort()).toEqual(['content_type', 'created_at', 'from', 'id', 'media_url', 'text'])
  })

  it('token errado ou de outro site não lê nada', async () => {
    const start = await chatPOST(req('POST', { action: 'start' }), params())
    const { token } = await start.json()
    expect((await chatGET(req('GET', undefined, { 'x-visitor-token': 'x'.repeat(43) }), params())).status).toBe(401)
    expect((await chatGET(req('GET', undefined, { 'x-visitor-token': token }), params(KEY_B))).status).toBe(401)
    expect((await chatPOST(req('POST', { text: 'oi' }), params())).status).toBe(401)
  })

  it('RF-KOM-002d-D19: webchat registra recepção do servidor, sem aceitar horário do navegador ou da execução tardia', async () => {
    const start = await chatPOST(req('POST', { action: 'start' }), params())
    const { token } = await start.json()
    const received = Date.parse('2026-12-22T12:00:00Z')
    const now = vi.spyOn(Date, 'now').mockReturnValue(received)
    try {
      let resolveParams!: (value: { key: string }) => void
      const delayedParams = new Promise<{ key: string }>((resolve) => { resolveParams = resolve })
      const request = req('POST', {
        text: 'Oi', client_id: 'abcdefgh2', timestamp: '2099-01-01T00:00:00Z',
      }, { 'x-visitor-token': token })
      const pending = chatPOST(request, { params: delayedParams })
      now.mockReturnValue(received + 3600_000)
      resolveParams({ key: KEY })
      const result = await pending
      expect(result.status).toBe(200)
      const iso = new Date(received).toISOString()
      expect(db.tables.messages[0]).toMatchObject({
        created_at: iso, inbound_time_status: 'absent', inbound_time_source: 'server', inbound_occurred_at: iso,
      })
      expect((await result.json()).message.created_at).toBe(iso)
      // Same client id is still replay, not a new occurrence evaluated
      // against a later worker clock.
      const replay = await chatPOST(req('POST', { text: 'Oi', client_id: 'abcdefgh2' }, { 'x-visitor-token': token }), params())
      expect(replay.status).toBe(200)
      expect(db.tables.messages).toHaveLength(1)
      expect(db.tables.messages[0].inbound_occurred_at).toBe(iso)
    } finally {
      now.mockRestore()
    }
  })
})
