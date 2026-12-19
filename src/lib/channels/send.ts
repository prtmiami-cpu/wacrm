import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { SendMessageError } from '@/lib/whatsapp/send-message'
import { InstagramApiError, sendInstagramMessage } from '@/lib/instagram/api'
import { supabaseAdmin } from './admin-client'
import { previewText } from './inbound'
import { isWithinReplyWindow, type Channel } from './types'

// ------------------------------------------------------------
// Resposta da equipe nos canais novos (RF11, RF12). Chamado pela mesma
// rota de envio da caixa de entrada quando a conversa não é do WhatsApp.
//   - instagram: texto ou imagem, dentro da janela de 24 h do Instagram;
//   - webchat: texto; o widget do visitante busca a mensagem.
// ------------------------------------------------------------

export interface ChannelSendParams {
  conversationId: string
  channel: Extract<Channel, 'instagram' | 'webchat'>
  messageType: string
  contentText?: string | null
  mediaUrl?: string | null
  senderId?: string | null
}

export interface ChannelSendResult {
  messageId: string
  externalMessageId: string | null
}

export interface ChannelSendDeps {
  admin?: () => SupabaseClient
  sendInstagram?: typeof sendInstagramMessage
  now?: () => Date
}

export async function sendChannelMessage(
  db: SupabaseClient,
  accountId: string,
  params: ChannelSendParams,
  deps: ChannelSendDeps = {},
): Promise<ChannelSendResult> {
  const text = params.contentText?.trim() || null

  const allowed = params.channel === 'instagram' ? ['text', 'image'] : ['text']
  if (!allowed.includes(params.messageType)) {
    throw new SendMessageError(
      'unsupported_channel_message',
      params.channel === 'instagram'
        ? 'No Instagram dá para enviar texto ou imagem.'
        : 'No chat do site dá para enviar só texto.',
      400,
    )
  }
  if (params.messageType === 'text' && !text) {
    throw new SendMessageError('bad_request', 'content_text is required', 400)
  }
  // O Instagram baixa a imagem pelo link, então ele precisa ser público
  // (os arquivos do chat ficam em bucket privado, atrás de /api/media).
  if (params.messageType === 'image' && !/^https:\/\//i.test(params.mediaUrl ?? '')) {
    throw new SendMessageError('bad_request', 'A imagem precisa de um link público https.', 400)
  }

  const { data: conversation, error: convError } = await db
    .from('conversations')
    .select('id, account_id, channel, contact:contacts(id, instagram_user_id)')
    .eq('id', params.conversationId)
    .eq('account_id', accountId)
    .single()
  if (convError || !conversation) {
    throw new SendMessageError('not_found', 'Conversation not found', 404)
  }

  let externalMessageId: string | null = null
  let status: 'sent' | 'delivered' = 'delivered'

  if (params.channel === 'instagram') {
    const contact = (conversation as { contact?: { instagram_user_id?: string | null } | null }).contact
    const igsid = contact?.instagram_user_id
    if (!igsid) {
      throw new SendMessageError('bad_request', 'Este contato não tem Instagram ligado.', 400)
    }

    const { data: lastInbound } = await db
      .from('messages')
      .select('created_at')
      .eq('conversation_id', params.conversationId)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
    const lastAt = (lastInbound?.[0] as { created_at?: string } | undefined)?.created_at
    if (!isWithinReplyWindow(lastAt, deps.now?.() ?? new Date())) {
      throw new SendMessageError(
        'outside_window',
        'O Instagram só permite responder até 24 horas depois da última mensagem do cliente.',
        422,
      )
    }

    // O token só é lido pelo servidor (a coluna não é liberada ao cliente).
    const { data: config } = await (deps.admin ?? supabaseAdmin)()
      .from('instagram_config')
      .select('ig_user_id, access_token, is_active')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!config || !config.is_active) {
      throw new SendMessageError('not_configured', 'Instagram não está conectado nesta empresa.', 400)
    }

    let token: string
    try {
      token = decrypt(config.access_token)
    } catch {
      throw new SendMessageError('not_configured', 'Token do Instagram ilegível. Conecte de novo.', 500)
    }

    try {
      const sent = await (deps.sendInstagram ?? sendInstagramMessage)({
        igUserId: config.ig_user_id,
        accessToken: token,
        recipientId: igsid,
        text: params.messageType === 'text' ? text : null,
        imageUrl: params.messageType === 'image' ? params.mediaUrl : null,
      })
      externalMessageId = sent.messageId
      status = 'sent'
    } catch (err) {
      const msg = err instanceof InstagramApiError ? err.message : 'Falha ao enviar ao Instagram'
      throw new SendMessageError('provider_error', `Instagram: ${msg}`, err instanceof InstagramApiError && err.status < 500 ? 400 : 502)
    }
  }

  const { data: row, error: insertError } = await db
    .from('messages')
    .insert({
      conversation_id: params.conversationId,
      sender_type: 'agent',
      sender_id: params.senderId ?? null,
      content_type: params.messageType,
      content_text: text,
      media_url: params.messageType === 'image' ? params.mediaUrl : null,
      message_id: externalMessageId,
      status,
    })
    .select('id')
    .single()
  if (insertError || !row) {
    throw new SendMessageError(
      'db_error',
      `Message sent but failed to save to DB: ${insertError?.message ?? 'unknown'}`,
      500,
    )
  }

  const now = new Date().toISOString()
  await db
    .from('conversations')
    .update({
      last_message_text: previewText(text, params.messageType),
      last_message_at: now,
      updated_at: now,
    })
    .eq('id', params.conversationId)

  return { messageId: (row as { id: string }).id, externalMessageId }
}
