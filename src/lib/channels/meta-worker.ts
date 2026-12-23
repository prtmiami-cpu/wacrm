import type { SupabaseClient } from '@supabase/supabase-js'
import { processWhatsappWebhook, type WhatsAppWebhookEntry } from '@/lib/whatsapp/webhook-handler'
import { processInstagramWebhook } from '@/lib/instagram/process'
import type { InstagramWebhookBody } from '@/lib/instagram/webhook'
import { MetaProcessingError, type ClaimedMetaEvent } from './meta-queue'

export async function processClaimedMetaEvent(db: SupabaseClient, event: ClaimedMetaEvent): Promise<void> {
  const receivedAt = Date.parse(event.received_at)
  if (!Number.isFinite(receivedAt)) throw new MetaProcessingError('invalid_event')
  if (event.channel === 'whatsapp') {
    await processWhatsappWebhook(event.payload.body as { entry?: WhatsAppWebhookEntry[] }, receivedAt, event.account_id)
  } else if (event.channel === 'instagram') {
    await processInstagramWebhook(db, event.payload.body as InstagramWebhookBody, {
      serverReceivedAtMs: receivedAt, expectedAccountId: event.account_id,
    })
  } else {
    throw new MetaProcessingError('invalid_event')
  }
}
