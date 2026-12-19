import { beforeEach, describe, expect, it, vi } from 'vitest'

// A rota de envio da caixa de entrada desvia Instagram e chat do site para o
// módulo de canais e mantém o WhatsApp no caminho de sempre.
const h = vi.hoisted(() => ({
  channel: 'instagram' as string,
  sendChannel: vi.fn(async () => ({ messageId: 'msg-1', externalMessageId: 'mid.1' })),
  sendWa: vi.fn(async () => ({ messageId: 'msg-wa', whatsappMessageId: 'wamid.1' })),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async () => ({
    supabase: {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          single: async () => ({ data: { id: 'conv1', channel: h.channel }, error: null }),
        }
        return q
      },
    },
    accountId: 'A',
    userId: 'u1',
  })),
  toErrorResponse: (e: unknown) => {
    throw e
  },
}))
vi.mock('@/lib/channels/send', () => ({ sendChannelMessage: h.sendChannel }))
vi.mock('@/lib/whatsapp/send-message', async (orig) => ({
  ...(await orig<typeof import('@/lib/whatsapp/send-message')>()),
  sendMessageToConversation: h.sendWa,
}))

import { POST } from './route'
import { SendMessageError } from '@/lib/whatsapp/send-message'

const call = () =>
  POST(
    new Request('https://app/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ conversation_id: 'conv1', message_type: 'text', content_text: 'Olá' }),
    }),
  )

beforeEach(() => {
  h.sendChannel.mockClear()
  h.sendWa.mockClear()
})

describe('POST /api/whatsapp/send por canal', () => {
  it('Instagram vai pelo módulo de canais', async () => {
    h.channel = 'instagram'
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, message_id: 'msg-1', channel_message_id: 'mid.1' })
    expect(h.sendChannel).toHaveBeenCalledWith(expect.anything(), 'A', expect.objectContaining({ channel: 'instagram', conversationId: 'conv1', contentText: 'Olá', senderId: 'u1' }))
    expect(h.sendWa).not.toHaveBeenCalled()
  })

  it('chat do site vai pelo módulo de canais', async () => {
    h.channel = 'webchat'
    await call()
    expect(h.sendChannel).toHaveBeenCalledWith(expect.anything(), 'A', expect.objectContaining({ channel: 'webchat' }))
  })

  it('WhatsApp e formulário seguem pelo envio do WhatsApp', async () => {
    for (const ch of ['whatsapp', 'form']) {
      h.channel = ch
      await call()
    }
    expect(h.sendWa).toHaveBeenCalledTimes(2)
    expect(h.sendChannel).not.toHaveBeenCalled()
  })

  it('erro do canal volta com o status certo', async () => {
    h.channel = 'instagram'
    h.sendChannel.mockRejectedValueOnce(new SendMessageError('outside_window', 'fora da janela', 422))
    const res = await call()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'fora da janela' })
  })
})
