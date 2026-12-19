import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { findOrCreateLeadContact, normalizeEmail } from '@/lib/channels/contacts'
import {
  findOrCreateChannelConversation,
  ingestInboundChannelMessage,
  resolveOwnerUserId,
} from '@/lib/channels/inbound'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  formatFormMessage,
  generateVisitorToken,
  hashVisitorToken,
  type FormSubmission,
} from './public'

// ------------------------------------------------------------
// Formulário e chat do site (RF12), lado do servidor. Sempre com o
// cliente service role: o visitante não tem login, e a empresa vem da
// chave pública do site.
// ------------------------------------------------------------

export interface SiteChannelRow {
  id: string
  account_id: string
  created_by: string | null
  name: string
  public_key: string
  allowed_origins: string[]
  form_enabled: boolean
  chat_enabled: boolean
  welcome_message: string | null
}

export async function loadSiteChannel(db: SupabaseClient, publicKey: string): Promise<SiteChannelRow | null> {
  const { data, error } = await db
    .from('site_channels')
    .select('id, account_id, created_by, name, public_key, allowed_origins, form_enabled, chat_enabled, welcome_message')
    .eq('public_key', publicKey)
    .maybeSingle()
  if (error) {
    console.error('[site] channel lookup failed:', error.message)
    return null
  }
  return (data as SiteChannelRow | null) ?? null
}

export interface FormResult {
  contactId: string
  conversationId: string
  contactCreated: boolean
}

/**
 * Envio do formulário: reaproveita o lead pelo telefone ou e-mail (ou cria),
 * grava o envio cru e põe o conteúdo na conversa do lead. Lead novo abre
 * conversa no canal 'form'; lead conhecido recebe na conversa que já tem.
 */
export async function submitSiteForm(
  db: SupabaseClient,
  site: SiteChannelRow,
  form: FormSubmission,
): Promise<FormResult | null> {
  const ownerUserId = await resolveOwnerUserId(db, site.account_id, site.created_by)
  if (!ownerUserId) return null

  const contact = await findOrCreateLeadContact(db, {
    accountId: site.account_id,
    ownerUserId,
    name: form.name,
    email: form.email,
    phone: form.phone,
  })
  if (!contact) return null

  const result = await ingestInboundChannelMessage(db, {
    accountId: site.account_id,
    ownerUserId,
    contactId: contact.contact.id,
    channel: 'form',
    externalMessageId: `form_${crypto.randomUUID()}`,
    text: formatFormMessage(form, site.name),
  })
  if (!result) return null

  const { error } = await db.from('form_submissions').insert({
    account_id: site.account_id,
    site_channel_id: site.id,
    contact_id: contact.contact.id,
    conversation_id: result.conversationId,
    payload: {
      name: form.name,
      email: form.email,
      phone: form.phone,
      message: form.message,
      ...form.extra,
    },
    page_url: form.pageUrl,
  })
  if (error) console.error('[site] form_submissions insert failed:', error.message)

  return {
    contactId: contact.contact.id,
    conversationId: result.conversationId,
    contactCreated: contact.wasCreated,
  }
}

export interface WebchatSessionRow {
  id: string
  account_id: string
  site_channel_id: string
  contact_id: string
  conversation_id: string
}

/**
 * Começa um atendimento no chat. Cada visitante vira um lead próprio do
 * canal 'webchat' (sem cruzar com o WhatsApp pelo e-mail: senão a resposta
 * da equipe sairia pelo WhatsApp em vez de aparecer no chat). Volta o
 * token que o navegador guarda.
 */
export async function startWebchatSession(
  db: SupabaseClient,
  site: SiteChannelRow,
  visitor: { name?: string | null; email?: string | null },
): Promise<{ token: string; session: WebchatSessionRow } | null> {
  const ownerUserId = await resolveOwnerUserId(db, site.account_id, site.created_by)
  if (!ownerUserId) return null

  const email = normalizeEmail(visitor.email)
  const name = visitor.name?.trim().slice(0, 120) || email || `Visitante ${site.name}`
  const { data: contact, error: contactError } = await db
    .from('contacts')
    .insert({ account_id: site.account_id, user_id: ownerUserId, phone: '', name, email })
    .select('id')
    .single()
  if (contactError || !contact) {
    console.error('[site] webchat contact create failed:', contactError?.message)
    return null
  }

  const conv = await findOrCreateChannelConversation(db, {
    accountId: site.account_id,
    ownerUserId,
    contactId: contact.id,
    channel: 'webchat',
  })
  if (!conv) return null

  const token = generateVisitorToken()
  const { data: session, error } = await db
    .from('webchat_sessions')
    .insert({
      account_id: site.account_id,
      site_channel_id: site.id,
      contact_id: contact.id,
      conversation_id: conv.conversation.id,
      token_hash: hashVisitorToken(token),
    })
    .select('id, account_id, site_channel_id, contact_id, conversation_id')
    .single()
  if (error || !session) {
    console.error('[site] webchat session create failed:', error?.message)
    return null
  }

  if (conv.created) {
    await dispatchWebhookEvent(db, site.account_id, 'conversation.created', {
      conversation_id: conv.conversation.id,
      contact_id: contact.id,
      channel: 'webchat',
    })
  }

  return { token, session: session as WebchatSessionRow }
}

export async function loadWebchatSession(
  db: SupabaseClient,
  site: SiteChannelRow,
  token: string | null,
): Promise<WebchatSessionRow | null> {
  if (!token || token.length < 20 || token.length > 200) return null
  const { data } = await db
    .from('webchat_sessions')
    .select('id, account_id, site_channel_id, contact_id, conversation_id')
    .eq('token_hash', hashVisitorToken(token))
    .eq('site_channel_id', site.id)
    .maybeSingle()
  return (data as WebchatSessionRow | null) ?? null
}

export async function postVisitorMessage(
  db: SupabaseClient,
  site: SiteChannelRow,
  session: WebchatSessionRow,
  text: string,
  clientMessageId?: string | null,
) {
  const ownerUserId = await resolveOwnerUserId(db, site.account_id, site.created_by)
  if (!ownerUserId) return null
  // O id do cliente torna o reenvio do widget (rede caiu) idempotente.
  const safeClientId =
    clientMessageId && /^[A-Za-z0-9_-]{8,64}$/.test(clientMessageId) ? clientMessageId : crypto.randomUUID()
  const result = await ingestInboundChannelMessage(db, {
    accountId: session.account_id,
    ownerUserId,
    contactId: session.contact_id,
    channel: 'webchat',
    externalMessageId: `webchat_${session.id}_${safeClientId}`,
    text,
  })
  await db
    .from('webchat_sessions')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', session.id)
  return result
}

export interface PublicChatMessage {
  id: string
  from: 'visitor' | 'team'
  text: string | null
  media_url: string | null
  content_type: string
  created_at: string
}

export function toPublicMessage(row: {
  id: string
  sender_type: string
  content_text: string | null
  media_url: string | null
  content_type: string
  created_at: string
}): PublicChatMessage {
  return {
    id: row.id,
    from: row.sender_type === 'customer' ? 'visitor' : 'team',
    text: row.content_text,
    media_url: row.media_url,
    content_type: row.content_type,
    created_at: row.created_at,
  }
}

/** Mensagens da conversa do visitante, só os campos que ele pode ver. */
export async function listWebchatMessages(
  db: SupabaseClient,
  session: WebchatSessionRow,
  since: string | null,
): Promise<PublicChatMessage[]> {
  let query = db
    .from('messages')
    .select('id, sender_type, content_text, media_url, content_type, created_at, status')
    .eq('conversation_id', session.conversation_id)
    .neq('status', 'failed')
    .order('created_at', { ascending: true })
    .limit(100)
  if (since && !Number.isNaN(Date.parse(since))) query = query.gt('created_at', since)
  const { data, error } = await query
  if (error) {
    console.error('[site] webchat messages lookup failed:', error.message)
    return []
  }
  return (data ?? []).map(toPublicMessage)
}
