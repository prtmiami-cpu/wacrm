import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn(async () => {}) }))

import { encrypt } from '@/lib/whatsapp/encryption'
import { createFakeDb } from '@/lib/channels/test-db'
import { processInstagramWebhook } from './process'

const body = (mid: string, sender = 'U1', biz = 'BIZ-A', text = 'Oi') => ({
  object: 'instagram',
  entry: [{ id: biz, messaging: [{ sender: { id: sender }, recipient: { id: biz }, timestamp: 1766145600000, message: { mid, text } }] }],
})
const serverReceivedAtMs = Date.parse('2026-12-22T12:00:00Z')

function seed() {
  return createFakeDb({
    instagram_config: [
      { id: 'cfg-a', account_id: 'A', created_by: 'ua', ig_user_id: 'BIZ-A', access_token: encrypt('tok-a'), is_active: true },
      { id: 'cfg-b', account_id: 'B', created_by: 'ub', ig_user_id: 'BIZ-B', access_token: encrypt('tok-b'), is_active: true },
    ],
  })
}

describe('processInstagramWebhook (RF11)', () => {
  it('cria lead e conversa do Instagram na empresa dona da conta', async () => {
    const db = seed()
    const profile = vi.fn(async () => ({ name: 'Ana Souza', username: 'ana' }))
    const r = await processInstagramWebhook(db.client, body('m1'), { profile, serverReceivedAtMs })
    expect(r).toEqual({ received: 1, stored: 1, skipped: 0 })
    expect(profile).toHaveBeenCalledWith('U1', 'tok-a')
    expect(db.tables.contacts).toHaveLength(1)
    expect(db.tables.contacts[0]).toMatchObject({ account_id: 'A', instagram_user_id: 'U1', name: 'Ana Souza', user_id: 'ua' })
    expect(db.tables.conversations[0]).toMatchObject({ account_id: 'A', channel: 'instagram' })
    expect(db.tables.messages[0]).toMatchObject({ content_text: 'Oi', message_id: 'm1', sender_type: 'customer' })
  })

  it('segunda mensagem reaproveita o lead e a conversa; reentrega não duplica', async () => {
    const db = seed()
    const profile = vi.fn(async () => ({ name: 'Ana', username: null }))
    await processInstagramWebhook(db.client, body('m1'), { profile, serverReceivedAtMs })
    await processInstagramWebhook(db.client, body('m2', 'U1', 'BIZ-A', 'Tudo bem?'), { profile, serverReceivedAtMs })
    const replay = await processInstagramWebhook(db.client, body('m2', 'U1', 'BIZ-A', 'Tudo bem?'), { profile, serverReceivedAtMs })
    expect(replay.stored).toBe(0)
    expect(db.tables.contacts).toHaveLength(1)
    expect(db.tables.conversations).toHaveLength(1)
    expect(db.tables.messages).toHaveLength(2)
    expect(db.tables.conversations[0].unread_count).toBe(2)
    expect(profile).toHaveBeenCalledTimes(1)
  })

  it('conta desconhecida ou desativada é ignorada, e cada empresa só recebe o que é dela', async () => {
    const db = seed()
    db.tables.instagram_config[1].is_active = false
    const profile = vi.fn(async () => null)
    const r1 = await processInstagramWebhook(db.client, body('x1', 'U1', 'BIZ-?'), { profile, serverReceivedAtMs })
    const r2 = await processInstagramWebhook(db.client, body('x2', 'U1', 'BIZ-B'), { profile, serverReceivedAtMs })
    expect(r1.skipped + r2.skipped).toBe(2)
    expect(db.tables.contacts ?? []).toHaveLength(0)
  })

  it.each([
    [serverReceivedAtMs - 60000, 'valid', 'provider', new Date(serverReceivedAtMs - 60000).toISOString()],
    [undefined, 'absent', 'server', new Date(serverReceivedAtMs).toISOString()],
    [serverReceivedAtMs + 300_001, 'invalid', 'provider', null],
    ['123abc', 'invalid', 'provider', null],
  ])('RF-KOM-002d-D19: envia ao RPC os campos temporais classificados: %s', async (timestamp, status, source, occurredAt) => {
    const db = seed()
    const profile = vi.fn(async () => null)
    const payload = body('m1')
    const m = payload.entry[0].messaging[0]
    const event = { ...m, timestamp }
    const now = vi.spyOn(Date, 'now').mockReturnValue(serverReceivedAtMs + 3600_000)
    try {
      const result = await processInstagramWebhook(db.client, {
        ...payload, entry: [{ ...payload.entry[0], messaging: [event] }],
      }, { profile, serverReceivedAtMs, expectedAccountId: 'A' })
      expect(result.stored).toBe(1)
      expect(db.tables.messages[0]).toMatchObject({
        created_at: occurredAt ?? new Date(serverReceivedAtMs).toISOString(),
        inbound_time_status: status, inbound_time_source: source, inbound_occurred_at: occurredAt,
      })
    } finally {
      now.mockRestore()
    }
  })

  it.each(['', '   '])('RF-KOM-002d-D18: mensagem persistida sem conteúdo processável não é finalizada como sucesso (%j)', async (text) => {
    const db = seed()
    const profile = vi.fn(async () => null)
    await expect(processInstagramWebhook(db.client, body('invalid','U1','BIZ-A',text), {
      profile, serverReceivedAtMs, expectedAccountId: 'A',
    })).rejects.toThrow('invalid_event')
    expect(db.tables.contacts ?? []).toHaveLength(0)
    expect(db.tables.messages ?? []).toHaveLength(0)
  })
  it('RF-KOM-002d-D12: worker rejeita alteração no mapeamento da conta persistida', async () => {
    const db = seed()
    const profile = vi.fn(async () => null)
    await expect(processInstagramWebhook(db.client, body('x1'), {
      profile, serverReceivedAtMs, expectedAccountId: 'B',
    })).rejects.toThrow('Instagram account mapping changed')
    expect(db.tables.contacts ?? []).toHaveLength(0)
    expect(db.tables.messages ?? []).toHaveLength(0)
  })
})
