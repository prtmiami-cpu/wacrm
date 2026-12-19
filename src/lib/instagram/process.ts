import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { findOrCreateInstagramContact } from '@/lib/channels/contacts'
import { ingestInboundChannelMessage, resolveOwnerUserId } from '@/lib/channels/inbound'
import { fetchInstagramProfile } from './api'
import { parseInstagramWebhook, type InstagramWebhookBody } from './webhook'

interface InstagramConfigRow {
  id: string
  account_id: string
  created_by: string | null
  ig_user_id: string
  access_token: string
  is_active: boolean
}

export interface ProcessSummary {
  received: number
  stored: number
  skipped: number
}

/**
 * Processa um webhook do Instagram já verificado: para cada mensagem, acha a
 * empresa pela conta profissional, cria ou reaproveita o lead pelo IGSID,
 * abre a conversa no canal 'instagram' e grava a mensagem (idempotente).
 */
export async function processInstagramWebhook(
  db: SupabaseClient,
  body: InstagramWebhookBody,
  deps: { profile?: typeof fetchInstagramProfile } = {},
): Promise<ProcessSummary> {
  const messages = parseInstagramWebhook(body)
  const summary: ProcessSummary = { received: messages.length, stored: 0, skipped: 0 }
  const configs = new Map<string, InstagramConfigRow | null>()
  const lookupProfile = deps.profile ?? fetchInstagramProfile

  for (const m of messages) {
    if (!configs.has(m.businessId)) {
      const { data, error } = await db
        .from('instagram_config')
        .select('id, account_id, created_by, ig_user_id, access_token, is_active')
        .eq('ig_user_id', m.businessId)
        .maybeSingle()
      if (error) console.error('[instagram] config lookup failed:', error.message)
      configs.set(m.businessId, (data as InstagramConfigRow | null) ?? null)
    }
    const config = configs.get(m.businessId)
    if (!config || !config.is_active) {
      console.warn('[instagram] message for unknown or inactive account:', m.businessId)
      summary.skipped++
      continue
    }

    const ownerUserId = await resolveOwnerUserId(db, config.account_id, config.created_by)
    if (!ownerUserId) {
      console.error('[instagram] no owner user for account', config.account_id)
      summary.skipped++
      continue
    }

    // Nome só é buscado quando o lead ainda não existe.
    const { data: known } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', config.account_id)
      .eq('instagram_user_id', m.senderId)
      .maybeSingle()

    let profile: { name: string | null; username: string | null } | null = null
    if (!known) {
      let token: string | null = null
      try {
        token = decrypt(config.access_token)
      } catch {
        console.error('[instagram] could not decrypt access token for account', config.account_id)
      }
      if (token) profile = await lookupProfile(m.senderId, token)
    }

    const contact = await findOrCreateInstagramContact(db, {
      accountId: config.account_id,
      ownerUserId,
      igsid: m.senderId,
      name: profile?.name,
      username: profile?.username,
    })
    if (!contact) {
      summary.skipped++
      continue
    }

    const result = await ingestInboundChannelMessage(db, {
      accountId: config.account_id,
      ownerUserId,
      contactId: contact.contact.id,
      channel: 'instagram',
      externalMessageId: m.mid,
      contentType: m.contentType,
      text: m.text,
      mediaUrl: m.mediaUrl,
      receivedAt: m.receivedAt,
    })
    if (result?.inserted) summary.stored++
    else summary.skipped++
  }
  return summary
}
