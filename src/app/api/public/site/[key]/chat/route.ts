import { supabaseAdmin } from '@/lib/channels/admin-client'
import { gateSite, json, preflight } from '@/lib/site/http'
import { validateChatText } from '@/lib/site/public'
import {
  listWebchatMessages,
  loadWebchatSession,
  postVisitorMessage,
  startWebchatSession,
  toPublicMessage,
} from '@/lib/site/service'

// RF12: chat do site.
//   POST { action: 'start', name?, email? }      → { token, messages: [] }
//   POST { text, client_id? } + X-Visitor-Token  → grava a mensagem do visitante
//   GET  ?since=<ISO>          + X-Visitor-Token  → mensagens novas (o widget consulta a cada poucos segundos)
export async function OPTIONS(request: Request) {
  return preflight(request)
}

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const gate = await gateSite(request, key, 'chatPoll')
  if (!gate.ok) return gate.response
  const { site, origin } = gate
  const db = supabaseAdmin()
  const session = await loadWebchatSession(db, site, request.headers.get('x-visitor-token'))
  if (!session) return json(origin, { error: 'Sessão não encontrada' }, 401)
  const since = new URL(request.url).searchParams.get('since')
  return json(origin, { messages: await listWebchatMessages(db, session, since) })
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const serverReceivedAtMs = Date.now()
  const { key } = await params
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const isStart = body?.action === 'start'
  const gate = await gateSite(request, key, isStart ? 'chatStart' : 'chatSend')
  if (!gate.ok) return gate.response
  const { site, origin } = gate
  if (!site.chat_enabled) return json(origin, { error: 'Chat desativado' }, 403)
  const db = supabaseAdmin()

  if (isStart) {
    const started = await startWebchatSession(db, site, {
      name: typeof body?.name === 'string' ? body.name : null,
      email: typeof body?.email === 'string' ? body.email : null,
    })
    if (!started) return json(origin, { error: 'Não foi possível abrir o chat' }, 500)
    return json(origin, { token: started.token, messages: [] }, 201)
  }

  const session = await loadWebchatSession(db, site, request.headers.get('x-visitor-token'))
  if (!session) return json(origin, { error: 'Sessão não encontrada' }, 401)
  const text = validateChatText(body?.text)
  if (!text) return json(origin, { error: 'Mensagem vazia' }, 400)

  const result = await postVisitorMessage(
    db,
    site,
    session,
    text,
    typeof body?.client_id === 'string' ? body.client_id : null,
    serverReceivedAtMs,
  ).catch(() => null)
  if (!result) return json(origin, { error: 'Não foi possível enviar' }, 500)
  return json(origin, {
    ok: true,
    message: result.messageId
      ? toPublicMessage({
          id: result.messageId,
          sender_type: 'customer',
          content_text: text,
          media_url: null,
          content_type: 'text',
          created_at: new Date(serverReceivedAtMs).toISOString(),
        })
      : null,
  })
}
