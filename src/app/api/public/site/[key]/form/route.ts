import {getClientIp} from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { gateSite, json, preflight } from '@/lib/site/http'
import { validateFormSubmission } from '@/lib/site/public'
import { submitSiteForm } from '@/lib/site/service'

// RF12: formulário do site. Aceita JSON ou formulário HTML comum
// (application/x-www-form-urlencoded / multipart). Cria ou reaproveita o
// lead e põe o envio na conversa dele.
export async function OPTIONS(request: Request) {
  return preflight(request)
}

async function readBody(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type') ?? ''
  if (type.includes('application/json')) return request.json().catch(() => null)
  if (type.includes('form')) {
    const data = await request.formData().catch(() => null)
    if (!data) return null
    const out: Record<string, string> = {}
    data.forEach((v, k) => {
      if (typeof v === 'string') out[k] = v
    })
    return out
  }
  return null
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const gate = await gateSite(request, key, 'form')
  if (!gate.ok) return gate.response
  const { site, origin } = gate
  if (!site.form_enabled) return json(origin, { error: 'Formulário desativado' }, 403)

  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 64 * 1024) return json(origin, { error: 'Envio grande demais' }, 413)

  const body = await readBody(request)
  const parsed = validateFormSubmission(body)
  if (!parsed.ok) {
    // Robô: responde como sucesso para não ensinar a burlar o campo-isca.
    if (parsed.reason === 'spam') return json(origin, { ok: true })
    return json(origin, { error: 'Dados inválidos', details: parsed.errors }, 400)
  }

  if (body && typeof body === 'object' && 'asset' in body && 'requestId' in body) {
    const { capture } = await import('@/lib/marketing/capture')
    return capture(site, origin, parsed.value, body,getClientIp(request))
  }
  if (request.headers.has('x-marketing-form')) return json(origin, {error:'Oferta inválida'},422)
  const result = await submitSiteForm(supabaseAdmin(), site, parsed.value)
  if (!result) return json(origin, { error: 'Não foi possível registrar o envio' }, 500)

  // Formulário HTML sem JavaScript: volta para a página com ?enviado=1.
  const accept = request.headers.get('accept') ?? ''
  const redirectTo = parsed.value.pageUrl
  if (!accept.includes('application/json') && redirectTo && /^https?:\/\//.test(redirectTo)) {
    try {
      const url = new URL(redirectTo)
      if (origin === null || url.origin === origin) {
        url.searchParams.set('enviado', '1')
        return Response.redirect(url.toString(), 303)
      }
    } catch {
      // segue com JSON
    }
  }
  return json(origin, { ok: true })
}
