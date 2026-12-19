import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { verifyInstagramSignature, type InstagramWebhookBody } from '@/lib/instagram/webhook'
import { processInstagramWebhook } from '@/lib/instagram/process'

// RF11: webhook do Instagram Direct. Mesmo desenho do webhook do WhatsApp:
// corpo cru limitado, assinatura HMAC conferida antes de tudo, resposta 200
// imediata e processamento dentro de after() para a Vercel não congelar a
// função no meio das gravações.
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
  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }
  if (!verifyInstagramSignature(rawBody, request.headers.get('x-hub-signature-256'))) {
    console.warn('[instagram webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: InstagramWebhookBody
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  after(async () => {
    try {
      await processInstagramWebhook(supabaseAdmin(), body)
    } catch (error) {
      console.error('[instagram webhook] processing failed:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}
