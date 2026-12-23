import { NextResponse, after } from 'next/server'
import { verifyWhatsappWebhook } from '@/lib/whatsapp/webhook-handler'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { persistMetaWebhook } from '@/lib/channels/meta-queue'
import { processClaimedMetaEvent } from '@/lib/channels/meta-worker'
import { drainMetaQueue } from '@/lib/channels/meta-queue'

export const maxDuration = 60

export async function GET(request: Request) {
  return verifyWhatsappWebhook(request)
}

export async function POST(request: Request) {
  const receivedAt = Date.now()
  const raw = await readCappedBody(request)
  if (raw === null) return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  if (!verifyMetaWebhookSignature(raw, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }
  let body: unknown
  try { body = JSON.parse(raw) }
  catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  try {
    const db = supabaseAdmin()
    const accepted = await persistMetaWebhook(db, 'whatsapp', body, receivedAt)
    if (accepted) after(async () => {
      try { await drainMetaQueue(db, event => processClaimedMetaEvent(db, event), 1) }
      catch { console.error('[meta] durable worker unavailable; cron will recover') }
    })
    return NextResponse.json({ status: 'received' }, { status: 200 })
  } catch {
    // No acknowledgement until the durable reservation of the delivery succeeds.
    return NextResponse.json({ error: 'Webhook persistence unavailable' }, { status: 503 })
  }
}
