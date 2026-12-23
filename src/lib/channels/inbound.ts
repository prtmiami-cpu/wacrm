import type { SupabaseClient } from '@supabase/supabase-js'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import type { Channel } from './types'
import { inboundTimeFields, type InboundTime } from './inbound-time'

// ------------------------------------------------------------
// Entrada comum dos canais novos (Instagram, chat do site, formulário).
//
// Segue as mesmas garantias do webhook do WhatsApp:
//   - uma conversa por (empresa, contato), com o índice único da 036 como
//     trava e reaproveitamento da linha vencedora numa corrida;
//   - inserção idempotente da mensagem por (conversation_id, message_id)
//     (índice da 037), então uma reentrega da Meta não duplica nada;
//   - contador de não lidas incrementado no banco (bump_conversation_on_inbound);
//   - conversa fechada reabre quando o cliente escreve;
//   - eventos públicos conversation.created e message.received.
// Usa sempre o cliente service role: quem chama já resolveu a empresa.
// ------------------------------------------------------------

export interface ConversationRow {
  id: string
  account_id: string
  contact_id: string
  status?: string | null
  channel?: string | null
  [key: string]: unknown
}

export async function findOrCreateChannelConversation(
  db: SupabaseClient,
  args: { accountId: string; ownerUserId: string; contactId: string; channel: Channel },
): Promise<{ conversation: ConversationRow; created: boolean } | null> {
  const findExisting = async () => {
    const { data, error } = await db
      .from('conversations')
      .select('*')
      .eq('account_id', args.accountId)
      .eq('contact_id', args.contactId)
      .order('created_at', { ascending: true })
      .limit(1)
    if (error) {
      console.error('[channels] conversation lookup failed:', error.message)
      return undefined
    }
    return (data?.[0] as ConversationRow | undefined) ?? null
  }

  const existing = await findExisting()
  if (existing === undefined) return null
  if (existing) return { conversation: existing, created: false }

  const { data: created, error } = await db
    .from('conversations')
    .insert({
      account_id: args.accountId,
      user_id: args.ownerUserId,
      contact_id: args.contactId,
      channel: args.channel,
    })
    .select()
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await findExisting()
      if (raced) return { conversation: raced, created: false }
    }
    console.error('[channels] conversation create failed:', error.message)
    return null
  }
  return { conversation: created as ConversationRow, created: true }
}

export type InboundChannelMessage = {
  accountId: string
  ownerUserId: string
  contactId?: string
  identity?: Record<string, unknown>
  /** ID do provedor (mid do Instagram) ou gerado por nós; chave de idempotência. */
  externalMessageId: string
  contentType?: 'text' | 'image' | 'video' | 'audio' | 'document'
  text: string | null
  mediaUrl?: string | null
  mediaType?: string | null
} & (
  | { channel: 'form'; receivedAt?: string }
  | { channel: Exclude<Channel, 'form'>; inboundTime: InboundTime; serverReceivedAtMs: number }
)

export interface InboundResult {
  conversationId: string
  conversationCreated: boolean
  /** false quando era uma reentrega já gravada. */
  inserted: boolean
  messageId: string | null
}

export function previewText(text: string | null, contentType: string): string {
  const trimmed = (text ?? '').trim()
  if (trimmed) return trimmed.length > 200 ? `${trimmed.slice(0, 197)}...` : trimmed
  return `[${contentType}]`
}

export async function ingestInboundChannelMessage(
  db: SupabaseClient,
  input: InboundChannelMessage,
): Promise<InboundResult | null> {
  const contentType = input.contentType ?? 'text'
  const message = {
    inbound_channel: input.channel === 'form' ? null : input.channel,
    content_type: contentType,
    content_text: input.text,
    media_url: input.mediaUrl ?? null,
    media_type: input.mediaType ?? null,
    message_id: input.externalMessageId,
    ...(input.channel === 'form'
      ? { created_at: input.receivedAt ?? new Date().toISOString() }
      : inboundTimeFields(input.inboundTime, input.serverReceivedAtMs)),
  }
  let conversation: ConversationRow
  let created: boolean
  let messageId: string | null
  if (input.channel === 'form') {
    // Formulários mantêm o fluxo de Marketing, sem criar negócio na Entrada.
    if (!input.contactId) return null
    const conv = await findOrCreateChannelConversation(db, { ...input, contactId: input.contactId })
    if (!conv) return null
    conversation = conv.conversation
    created = conv.created
    const { data, error } = await db.from('messages').upsert({
      ...message, conversation_id: conversation.id, sender_type: 'customer', status: 'delivered',
    }, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }).select('id')
    if (error) return null
    messageId = data?.[0]?.id ?? null
  } else {
    const { data, error } = await db.rpc('ingest_chat_message', {
      p_account: input.accountId, p_owner: input.ownerUserId,
      p_identity: input.identity ?? { id: input.contactId }, p_message: message,
    })
    if (error || !data) {
      console.error('[channels] inbound transaction failed', error?.code)
      // Durable deliveries must retain the event on transaction failure,
      // including 409. A replay is represented by successful data with
      // message_id=null, and is deliberately not treated as an error.
      throw Object.assign(new Error('Channel inbound transaction failed'), { code: error?.code })
    }
    conversation = data.conversation
    created = data.conversation_created
    messageId = data.message_id
  }
  if (created) {
    await dispatchWebhookEvent(db, input.accountId, 'conversation.created', {
      conversation_id: conversation.id, contact_id: conversation.contact_id, channel: input.channel,
    })
  }

  if (!messageId) {
    return {
      conversationId: conversation.id,
      conversationCreated: created,
      inserted: false,
      messageId: null,
    }
  }

  const { error: bumpError } = await db.rpc('bump_conversation_on_inbound', {
    p_conversation_id: conversation.id,
    p_last_message_text: previewText(input.text, contentType),
  })
  if (bumpError) console.error('[channels] conversation bump failed:', bumpError.message)

  await reopenClosedConversation(db, conversation)

  await dispatchWebhookEvent(db, input.accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: conversation.contact_id,
    channel: input.channel,
    external_message_id: input.externalMessageId,
    content_type: contentType,
    text: input.text,
  })

  return {
    conversationId: conversation.id,
    conversationCreated: created,
    inserted: true,
    messageId,
  }
}

/**
 * Usuário que assina as linhas criadas pelo canal (`user_id` é NOT NULL em
 * contatos e conversas). Usa quem configurou o canal; se essa pessoa saiu,
 * o dono da empresa.
 */
export async function resolveOwnerUserId(
  db: SupabaseClient,
  accountId: string,
  preferred: string | null | undefined,
): Promise<string | null> {
  if (preferred) return preferred
  const { data } = await db
    .from('profiles')
    .select('user_id, account_role')
    .eq('account_id', accountId)
    .in('account_role', ['owner', 'admin'])
    .order('account_role', { ascending: false })
    .limit(1)
  return (data?.[0] as { user_id?: string } | undefined)?.user_id ?? null
}
