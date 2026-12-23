import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { ingestInboundChannelMessage, resolveOwnerUserId } from '@/lib/channels/inbound'
import { fetchInstagramProfile } from './api'
import { MetaProcessingError } from '@/lib/channels/meta-queue'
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
  deps: { profile?: typeof fetchInstagramProfile; serverReceivedAtMs: number; expectedAccountId?: string },
): Promise<ProcessSummary> {
  const messages = parseInstagramWebhook(body, deps.serverReceivedAtMs)
  // Each reserved envelope contains exactly one commercial delivery. An empty
  // parse is a failed event, not a successful no-op that can erase its payload.
  if (deps.expectedAccountId !== undefined && messages.length !== 1) {
    throw new MetaProcessingError('invalid_event')
  }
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
      if (error) {
        console.error('[instagram] config lookup failed:', error.message)
        if (deps.expectedAccountId !== undefined) throw new Error('Instagram config lookup failed')
      }
      configs.set(m.businessId, (data as InstagramConfigRow | null) ?? null)
    }
    const config = configs.get(m.businessId)
    if (!config || !config.is_active) {
      console.warn('[instagram] message for unknown or inactive account:', m.businessId)
      summary.skipped++
      if (deps.expectedAccountId !== undefined) throw new Error('Instagram config mapping unavailable or inactive')
      continue
    }
    if (deps.expectedAccountId !== undefined && config.account_id !== deps.expectedAccountId) {
      throw new Error('Instagram account mapping changed')
    }

    const ownerUserId = await resolveOwnerUserId(db, config.account_id, config.created_by)
    if (!ownerUserId) {
      console.error('[instagram] no owner user for account', config.account_id)
      summary.skipped++
      if (deps.expectedAccountId !== undefined) throw new Error('Instagram owner unavailable')
      continue
    }

    // Nome só é buscado quando o lead ainda não existe.
    const { data: known, error: knownError } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', config.account_id)
      .eq('instagram_user_id', m.senderId)
      .maybeSingle()
    if (knownError && deps.expectedAccountId !== undefined) throw new Error('Instagram contact lookup failed')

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

    const result = await ingestInboundChannelMessage(db, {
      accountId: config.account_id,
      ownerUserId,
      identity: {
        instagram_user_id: m.senderId,
        instagram_username: profile?.username,
        name: profile?.name?.trim() || (profile?.username ? '@' + profile.username : 'Instagram ' + m.senderId.slice(-6)),
      },
      channel: 'instagram',
      externalMessageId: m.mid,
      contentType: m.contentType,
      text: m.text,
      mediaUrl: m.mediaUrl,
      inboundTime: m.inboundTime,
      serverReceivedAtMs: deps.serverReceivedAtMs,
    })
    if (result?.inserted) summary.stored++
    else summary.skipped++
  }
  return summary
}
