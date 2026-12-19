/**
 * Canais de atendimento (RF11, RF12). O valor é o que fica em
 * `conversations.channel` (migration 075).
 */
export const CHANNELS = ['whatsapp', 'instagram', 'webchat', 'form'] as const

export type Channel = (typeof CHANNELS)[number]

export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value)
}

/** Lê o canal de uma linha de conversa; linhas antigas sem a coluna são WhatsApp. */
export function channelOf(conversation: { channel?: string | null } | null | undefined): Channel {
  return isChannel(conversation?.channel) ? conversation!.channel as Channel : 'whatsapp'
}

/**
 * Canais respondidos pelo próprio módulo de canais. 'whatsapp' e 'form'
 * seguem pelo envio do WhatsApp (um lead de formulário com telefone é
 * respondido no WhatsApp).
 */
export function isNativeChannelSend(channel: Channel): channel is 'instagram' | 'webchat' {
  return channel === 'instagram' || channel === 'webchat'
}

/** Janela padrão de resposta do Instagram: 24 h após a última mensagem do cliente. */
export const INSTAGRAM_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000

export function isWithinReplyWindow(
  lastCustomerMessageAt: string | Date | null | undefined,
  now: Date = new Date(),
  windowMs: number = INSTAGRAM_REPLY_WINDOW_MS,
): boolean {
  if (!lastCustomerMessageAt) return false
  const at = new Date(lastCustomerMessageAt).getTime()
  if (!Number.isFinite(at)) return false
  return now.getTime() - at <= windowMs
}
