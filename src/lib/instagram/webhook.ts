import crypto from 'node:crypto'
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature'
import { classifyInboundTime, inboundTimeFields, type InboundTime } from '@/lib/channels/inbound-time'

// ------------------------------------------------------------
// Webhook do Instagram (API do Instagram com login do Instagram).
//
// A Meta assina o corpo cru com o segredo do app e manda
// `x-hub-signature-256: sha256=<hex>`, igual ao WhatsApp. Quando o app do
// Instagram é outro app da Meta, o segredo vai em INSTAGRAM_APP_SECRET;
// sem ele, vale META_APP_SECRET. Sem nenhum dos dois, recusa tudo.
//
// Corpo de uma mensagem recebida:
// { "object": "instagram",
//   "entry": [{ "id": "<IG_ID da empresa>", "time": 1700000000000,
//     "messaging": [{ "sender": { "id": "<IGSID>" },
//                     "recipient": { "id": "<IG_ID>" },
//                     "timestamp": 1700000000000,
//                     "message": { "mid": "...", "text": "oi",
//                                  "attachments": [{ "type": "image", "payload": { "url": "..." } }],
//                                  "is_echo": false } }] }] }
// ------------------------------------------------------------

export function instagramAppSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const own = parseAppSecrets(env.INSTAGRAM_APP_SECRET)
  return own.length > 0 ? own : parseAppSecrets(env.META_APP_SECRET)
}

export function verifyInstagramSignature(
  rawBody: string,
  signatureHeader: string | null,
  secrets: string[] = instagramAppSecrets(),
): boolean {
  if (!signatureHeader || secrets.length === 0) return false
  const given = Buffer.from(signatureHeader)
  return secrets.some((secret) => {
    const expected = Buffer.from(
      'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex'),
    )
    return given.length === expected.length && crypto.timingSafeEqual(given, expected)
  })
}

export type InstagramContentType = 'text' | 'image' | 'video' | 'audio' | 'document'

export interface InstagramInboundMessage {
  /** Conta profissional que recebeu (casa com instagram_config.ig_user_id). */
  businessId: string
  /** Quem escreveu. */
  senderId: string
  mid: string
  text: string | null
  contentType: InstagramContentType
  mediaUrl: string | null
  receivedAt: string
  inboundTime: InboundTime
}

interface RawAttachment {
  type?: string
  payload?: { url?: string }
}

interface RawMessaging {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: unknown
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    is_deleted?: boolean
    is_unsupported?: boolean
    attachments?: RawAttachment[] | RawAttachment
  }
}

export interface InstagramWebhookBody {
  object?: string
  entry?: Array<{ id?: string; time?: number; messaging?: RawMessaging[] }>
}

function mapAttachmentType(type: string | undefined): InstagramContentType {
  switch (type) {
    case 'image':
    case 'video':
    case 'audio':
      return type
    case 'file':
      return 'document'
    default:
      // share, story_mention, reel, ig_reel... ficam como texto com o link.
      return 'text'
  }
}

/**
 * Extrai as mensagens novas do cliente. Ignora ecos (mensagens que a própria
 * empresa mandou), apagadas, leituras, reações e qualquer evento sem mid.
 */
export function parseInstagramWebhook(body: InstagramWebhookBody, serverReceivedAtMs: number): InstagramInboundMessage[] {
  if (!body || body.object !== 'instagram' || !Array.isArray(body.entry)) return []
  const out: InstagramInboundMessage[] = []

  for (const entry of body.entry) {
    for (const event of entry.messaging ?? []) {
      const msg = event.message
      const senderId = event.sender?.id
      const recipient = event.recipient?.id
      if (recipient && entry.id && recipient !== entry.id) continue
      const businessId = recipient ?? entry.id
      if (!msg || typeof msg.mid !== 'string' || !msg.mid.trim()
        || typeof senderId !== 'string' || !senderId.trim()
        || typeof businessId !== 'string' || !businessId.trim()) continue
      if (msg.is_echo === true || msg.is_deleted === true) continue
      // Mensagem para si mesmo (conta da empresa escrevendo para ela).
      if (senderId === businessId) continue

      const attachments = Array.isArray(msg.attachments)
        ? msg.attachments
        : msg.attachments
          ? [msg.attachments]
          : []
      const first = attachments[0]
      let contentType: InstagramContentType = 'text'
      let mediaUrl: string | null = null
      let text = typeof msg.text === 'string' && msg.text.trim() ? msg.text : null

      if (first) {
        contentType = mapAttachmentType(first.type)
        mediaUrl = typeof first.payload?.url === 'string' && first.payload.url.trim() ? first.payload.url : null
        if (contentType === 'text' && mediaUrl) {
          text = text ? `${text}\n${mediaUrl}` : mediaUrl
          mediaUrl = null
        }
      }
      if (!text && !mediaUrl) {
        if (msg.is_unsupported !== true) continue
        text = '[mensagem do Instagram não suportada]'
      }

      // entry.time describes the batch, not this customer's message. A
      // present invalid event timestamp must never be replaced by it.
      const inboundTime = classifyInboundTime({
        timestamp: event.timestamp, unit: 'milliseconds', serverReceivedAtMs,
      })
      out.push({
        businessId,
        senderId,
        mid: msg.mid,
        text,
        contentType,
        mediaUrl,
        receivedAt: inboundTimeFields(inboundTime, serverReceivedAtMs).created_at,
        inboundTime,
      })
    }
  }
  return out
}
