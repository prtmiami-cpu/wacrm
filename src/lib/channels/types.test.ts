import { describe, expect, it } from 'vitest'
import { channelOf, isNativeChannelSend, isWithinReplyWindow } from './types'

describe('canais', () => {
  it('conversa sem canal é WhatsApp', () => {
    expect(channelOf(null)).toBe('whatsapp')
    expect(channelOf({ channel: null })).toBe('whatsapp')
    expect(channelOf({ channel: 'lixo' })).toBe('whatsapp')
    expect(channelOf({ channel: 'instagram' })).toBe('instagram')
  })

  it('só Instagram e chat do site saem pelo módulo de canais', () => {
    expect(isNativeChannelSend('instagram')).toBe(true)
    expect(isNativeChannelSend('webchat')).toBe(true)
    expect(isNativeChannelSend('whatsapp')).toBe(false)
    expect(isNativeChannelSend('form')).toBe(false)
  })

  it('janela de 24 h', () => {
    const now = new Date('2026-12-19T12:00:00Z')
    expect(isWithinReplyWindow('2026-12-18T12:00:01Z', now)).toBe(true)
    expect(isWithinReplyWindow('2026-12-18T11:59:59Z', now)).toBe(false)
    expect(isWithinReplyWindow(null, now)).toBe(false)
    expect(isWithinReplyWindow('não é data', now)).toBe(false)
  })
})
