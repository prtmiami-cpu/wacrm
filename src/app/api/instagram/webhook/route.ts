import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { verifyInstagramSignature } from '@/lib/instagram/webhook'
import { persistMetaWebhook, drainMetaQueue } from '@/lib/channels/meta-queue'
import { processClaimedMetaEvent } from '@/lib/channels/meta-worker'

// RF11: verify signature and persist before acknowledgement.
export const maxDuration = 60

// GET: verificação do endereço no painel da Meta. O token de verificação é
// um só por instalação (INSTAGRAM_VERIFY_TOKEN), porque o webhook do
// Instagram é configurado no app, não em cada conta.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const mode = searchParams.get('hub.mode')
  const challenge = searchParams.get('hub.challenge')
  const presented = searchParams.get('hub.verify_token')
  const expected = process.env.INSTAGRAM_VERIFY_TOKEN?.trim()

  if (mode !== 'subscribe' || !challenge || !presented) {
    return NextResponse.json({ error: 'Missing verification parameters' }, { status: 400 })
  }
  if (!expected || !verifyTokenMatches(expected, presented)) {
    return NextResponse.json({ error: 'Verification token mismatch' }, { status: 403 })
  }
  return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(request: Request) {
  const receivedAt = Date.now()
  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }
  if (!verifyInstagramSignature(rawBody, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: unknown
  try { body = JSON.parse(rawBody) }
  catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  try {
    const db = supabaseAdmin()
    const accepted = await persistMetaWebhook(db, 'instagram', body, receivedAt)
    if (accepted) after(async () => {
      try { await drainMetaQueue(db, event => processClaimedMetaEvent(db, event), 1) }
      catch { console.error('[meta] durable worker unavailable; cron will recover') }
    })
    return NextResponse.json({ status: 'received' }, { status: 200 })
  } catch {
    return NextResponse.json({ error: 'Webhook persistence unavailable' }, { status: 503 })
  }
}
