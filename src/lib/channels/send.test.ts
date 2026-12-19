import { describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/whatsapp/encryption'
import { createFakeDb } from './test-db'
import { sendChannelMessage } from './send'

const NOW = new Date('2026-12-19T12:00:00Z')

function seed(lastCustomerAt: string, channel: 'instagram' | 'webchat' = 'instagram') {
  return createFakeDb({
    contacts: [{ id: 'c1', account_id: 'A', phone: '', instagram_user_id: channel === 'instagram' ? 'U1' : null }],
    conversations: [{ id: 'conv1', account_id: 'A', contact_id: 'c1', channel }],
    messages: [{ id: 'in1', conversation_id: 'conv1', sender_type: 'customer', content_text: 'oi', created_at: lastCustomerAt }],
    instagram_config: [{ account_id: 'A', ig_user_id: 'BIZ', access_token: encrypt('tok'), is_active: true }],
  })
}

describe('sendChannelMessage', () => {
  it('Instagram: envia dentro da janela, grava a mensagem da equipe e atualiza a conversa', async () => {
    const db = seed('2026-12-19T02:00:00Z')
    const sendInstagram = vi.fn(async () => ({ messageId: 'mid.out' }))
    const r = await sendChannelMessage(
      db.client,
      'A',
      { conversationId: 'conv1', channel: 'instagram', messageType: 'text', contentText: 'Olá!', senderId: 'agent1' },
      { admin: () => db.client, sendInstagram, now: () => NOW },
    )
    expect(sendInstagram).toHaveBeenCalledWith({ igUserId: 'BIZ', accessToken: 'tok', recipientId: 'U1', text: 'Olá!', imageUrl: null })
    expect(r.externalMessageId).toBe('mid.out')
    const out = db.tables.messages.find((m) => m.sender_type === 'agent')
    expect(out).toMatchObject({ content_text: 'Olá!', message_id: 'mid.out', status: 'sent', sender_id: 'agent1' })
    expect(db.tables.conversations[0].last_message_text).toBe('Olá!')
  })

  it('Instagram: fora das 24 h recusa sem chamar a Meta', async () => {
    const db = seed('2026-12-18T10:00:00Z')
    const sendInstagram = vi.fn()
    await expect(
      sendChannelMessage(
        db.client,
        'A',
        { conversationId: 'conv1', channel: 'instagram', messageType: 'text', contentText: 'oi' },
        { admin: () => db.client, sendInstagram, now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'outside_window', status: 422 })
    expect(sendInstagram).not.toHaveBeenCalled()
  })

  it('Instagram: imagem precisa de link público https', async () => {
    const db = seed('2026-12-19T11:00:00Z')
    await expect(
      sendChannelMessage(
        db.client,
        'A',
        { conversationId: 'conv1', channel: 'instagram', messageType: 'image', mediaUrl: '/api/media/chat-media/x.jpg' },
        { admin: () => db.client, sendInstagram: vi.fn(), now: () => NOW },
      ),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('não envia para conversa de outra empresa', async () => {
    const db = seed('2026-12-19T11:00:00Z')
    const sendInstagram = vi.fn()
    await expect(
      sendChannelMessage(
        db.client,
        'B',
        { conversationId: 'conv1', channel: 'instagram', messageType: 'text', contentText: 'x' },
        { admin: () => db.client, sendInstagram, now: () => NOW },
      ),
    ).rejects.toMatchObject({ status: 404 })
    expect(sendInstagram).not.toHaveBeenCalled()
  })

  it('chat do site: grava a resposta (sem janela) e recusa mídia', async () => {
    const db = seed('2026-01-01T00:00:00Z', 'webchat')
    const r = await sendChannelMessage(
      db.client,
      'A',
      { conversationId: 'conv1', channel: 'webchat', messageType: 'text', contentText: 'Já te ajudo' },
      { admin: () => db.client, now: () => NOW },
    )
    expect(r.externalMessageId).toBeNull()
    expect(db.tables.messages.at(-1)).toMatchObject({ sender_type: 'agent', status: 'delivered', content_text: 'Já te ajudo' })
    await expect(
      sendChannelMessage(db.client, 'A', { conversationId: 'conv1', channel: 'webchat', messageType: 'image', mediaUrl: 'https://x' }),
    ).rejects.toMatchObject({ code: 'unsupported_channel_message' })
  })
})
