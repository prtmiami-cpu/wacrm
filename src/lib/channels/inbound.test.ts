import { beforeEach, describe, expect, it, vi } from 'vitest'

const events: Array<{ accountId: string; event: string; data: unknown }> = []
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: vi.fn(async (_db: unknown, accountId: string, event: string, data: unknown) => {
    events.push({ accountId, event, data })
  }),
}))

import { createFakeDb } from './test-db'
import { findOrCreateInstagramContact, findOrCreateLeadContact } from './contacts'
import { ingestInboundChannelMessage, previewText, resolveOwnerUserId } from './inbound'
import { classifyInboundTime } from './inbound-time'

beforeEach(() => {
  events.length = 0
})

const A = 'acct-A'
const B = 'acct-B'
const serverReceivedAtMs = Date.parse('2026-12-22T12:00:00Z')
const temporal = {
  serverReceivedAtMs,
  inboundTime: classifyInboundTime({ unit: 'milliseconds', serverReceivedAtMs }),
}

describe('ingestInboundChannelMessage', () => {
  it('abre a conversa no canal certo, grava a mensagem e conta como não lida', async () => {
    const db = createFakeDb({ contacts: [{ id: 'c1', account_id: A, phone: '' }] })
    const res = await ingestInboundChannelMessage(db.client, {
      accountId: A,
      ownerUserId: 'u1',
      contactId: 'c1',
      channel: 'instagram',
      ...temporal,
      externalMessageId: 'mid.1',
      text: 'Olá',
    })
    expect(res).toMatchObject({ inserted: true, conversationCreated: true })
    expect(db.tables.conversations).toHaveLength(1)
    expect(db.tables.conversations[0]).toMatchObject({ channel: 'instagram', account_id: A, unread_count: 1 })
    expect(db.tables.messages[0]).toMatchObject({ sender_type: 'customer', inbound_channel: 'instagram', content_text: 'Olá', message_id: 'mid.1' })
    expect(events.map((e) => e.event)).toEqual(['conversation.created', 'message.received'])
  })

  it('reentrega do mesmo id não duplica mensagem nem incrementa de novo', async () => {
    const db = createFakeDb({ contacts: [{ id: 'c1', account_id: A, phone: '' }] })
    const input = {
      accountId: A,
      ownerUserId: 'u1',
      contactId: 'c1',
      channel: 'instagram' as const,
      ...temporal,
      externalMessageId: 'mid.1',
      text: 'Olá',
    }
    await ingestInboundChannelMessage(db.client, input)
    const again = await ingestInboundChannelMessage(db.client, input)
    expect(again).toMatchObject({ inserted: false })
    expect(db.tables.messages).toHaveLength(1)
    expect(db.tables.conversations).toHaveLength(1)
    expect(db.tables.conversations[0].unread_count).toBe(1)
  })

  it('reaproveita a conversa existente do contato e reabre se estava fechada', async () => {
    const db = createFakeDb({
      contacts: [{ id: 'c1', account_id: A, phone: '5511999990000' }],
      conversations: [{ id: 'conv-wa', account_id: A, contact_id: 'c1', channel: 'whatsapp', status: 'closed', created_at: '2026-01-01' }],
    })
    const res = await ingestInboundChannelMessage(db.client, {
      accountId: A,
      ownerUserId: 'u1',
      contactId: 'c1',
      channel: 'form',
      externalMessageId: 'form_1',
      text: 'Quero orçamento',
    })
    expect(db.tables.messages[0].inbound_channel).toBeNull()
    expect(res?.conversationId).toBe('conv-wa')
    expect(db.tables.conversations).toHaveLength(1)
    expect(db.tables.conversations[0].status).toBe('open')
  })

  it('RF-KOM-002d-D19: preserva a classificação e fonte no RPC e não substitui ocorrência inválida', async () => {
    const db = createFakeDb({ contacts: [{ id: 'c1', account_id: A, phone: '' }] })
    const inboundTime = classifyInboundTime({ timestamp: 'bad', unit: 'milliseconds', serverReceivedAtMs })
    await ingestInboundChannelMessage(db.client, {
      ...temporal, inboundTime, accountId: A, ownerUserId: 'u1', contactId: 'c1',
      channel: 'instagram', externalMessageId: 'mid.invalid', text: 'Oi',
    })
    expect(db.rpcCalls.find((call) => call.fn === 'ingest_chat_message')?.args.p_message).toMatchObject({
      created_at: new Date(serverReceivedAtMs).toISOString(),
      inbound_time_status: 'invalid', inbound_time_source: 'provider', inbound_occurred_at: null,
    })
  })

  it('RF-KOM-002d-D12/D17: erro RPC interno rejeita, sem converter falha em replay', async () => {
    const db = createFakeDb()
    vi.spyOn(db.client, 'rpc').mockResolvedValueOnce({ data: null, error: { code: '40001', message: 'conflict' } } as never)
    await expect(ingestInboundChannelMessage(db.client, {
      ...temporal, accountId: A, ownerUserId: 'u1', contactId: 'c1', channel: 'instagram',
      externalMessageId: 'mid.error', text: 'Oi',
    })).rejects.toThrow('Channel inbound transaction failed')
    expect(events).toHaveLength(0)
  })
})

describe('findOrCreateInstagramContact', () => {
  it('cria uma vez por IGSID e reaproveita depois', async () => {
    const db = createFakeDb()
    const first = await findOrCreateInstagramContact(db.client, {
      accountId: A, ownerUserId: 'u1', igsid: 'IG1', name: 'Ana', username: 'ana',
    })
    const second = await findOrCreateInstagramContact(db.client, {
      accountId: A, ownerUserId: 'u1', igsid: 'IG1', name: 'Outro nome',
    })
    expect(first?.wasCreated).toBe(true)
    expect(second?.wasCreated).toBe(false)
    expect(second?.contact.id).toBe(first?.contact.id)
    expect(db.tables.contacts).toHaveLength(1)
    expect(db.tables.contacts[0]).toMatchObject({ name: 'Ana', instagram_username: 'ana', phone: '' })
  })

  it('o mesmo IGSID em outra empresa vira outro lead (empresa A não enxerga a B)', async () => {
    const db = createFakeDb()
    const a = await findOrCreateInstagramContact(db.client, { accountId: A, ownerUserId: 'u1', igsid: 'IG1' })
    const b = await findOrCreateInstagramContact(db.client, { accountId: B, ownerUserId: 'u2', igsid: 'IG1' })
    expect(a?.contact.id).not.toBe(b?.contact.id)
    expect(db.tables.contacts.map((c) => c.account_id).sort()).toEqual([A, B])
  })

  it('sem nome usa o @usuário', async () => {
    const db = createFakeDb()
    const r = await findOrCreateInstagramContact(db.client, { accountId: A, ownerUserId: 'u1', igsid: 'IG9', username: 'loja' })
    expect(r?.contact.name).toBe('@loja')
  })
})

describe('findOrCreateLeadContact', () => {
  it('reaproveita o lead do WhatsApp pelo telefone', async () => {
    const db = createFakeDb({ contacts: [{ id: 'wa1', account_id: A, phone: '+55 11 99999-0000', name: 'Bia' }] })
    const r = await findOrCreateLeadContact(db.client, {
      accountId: A, ownerUserId: 'u1', name: 'Beatriz', phone: '5511999990000', email: 'BIA@x.com',
    })
    expect(r).toMatchObject({ wasCreated: false })
    expect(r?.contact.id).toBe('wa1')
    // completa só o que estava em branco: e-mail sim, nome não
    expect(db.tables.contacts[0]).toMatchObject({ name: 'Bia', email: 'bia@x.com' })
    expect(db.tables.contacts).toHaveLength(1)
  })

  it('reaproveita pelo e-mail sem diferenciar maiúsculas', async () => {
    const db = createFakeDb({ contacts: [{ id: 'e1', account_id: A, phone: '', email: 'joao@ex.com' }] })
    const r = await findOrCreateLeadContact(db.client, { accountId: A, ownerUserId: 'u1', email: 'Joao@Ex.com' })
    expect(r?.contact.id).toBe('e1')
  })

  it('não cruza empresas', async () => {
    const db = createFakeDb({ contacts: [{ id: 'e1', account_id: B, phone: '', email: 'joao@ex.com' }] })
    const r = await findOrCreateLeadContact(db.client, { accountId: A, ownerUserId: 'u1', email: 'joao@ex.com' })
    expect(r?.wasCreated).toBe(true)
    expect(r?.contact.account_id).toBe(A)
  })

  it('cria lead novo quando não acha', async () => {
    const db = createFakeDb()
    const r = await findOrCreateLeadContact(db.client, { accountId: A, ownerUserId: 'u1', name: 'Caio', phone: '11988887777' })
    expect(r).toMatchObject({ wasCreated: true })
    expect(db.tables.contacts[0]).toMatchObject({ name: 'Caio', phone: '11988887777', user_id: 'u1' })
  })
})

describe('apoio', () => {
  it('previewText corta texto longo e usa o tipo quando vazio', () => {
    expect(previewText('  oi  ', 'text')).toBe('oi')
    expect(previewText(null, 'image')).toBe('[image]')
    expect(previewText('x'.repeat(300), 'text')).toHaveLength(200)
  })

  it('resolveOwnerUserId prefere quem configurou e cai para o dono', async () => {
    const db = createFakeDb({
      profiles: [
        { user_id: 'adm', account_id: A, account_role: 'admin' },
        { user_id: 'own', account_id: A, account_role: 'owner' },
      ],
    })
    expect(await resolveOwnerUserId(db.client, A, 'creator')).toBe('creator')
    expect(await resolveOwnerUserId(db.client, A, null)).toBe('own')
    expect(await resolveOwnerUserId(db.client, B, null)).toBeNull()
  })
})
