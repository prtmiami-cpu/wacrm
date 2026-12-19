import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { corsHeaders, isOriginAllowed, isWellFormedSiteKey } from './public'
import { loadSiteChannel, type SiteChannelRow } from './service'

// Partes comuns das rotas públicas do site: CORS, chave, origem e limite.

export const SITE_RATE_LIMITS = {
  form: { limit: 10, windowMs: 10 * 60_000 },
  chatStart: { limit: 10, windowMs: 10 * 60_000 },
  chatSend: { limit: 30, windowMs: 60_000 },
  chatPoll: { limit: 120, windowMs: 60_000 },
} as const

export function json(origin: string | null, body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: corsHeaders(origin) })
}

export function preflight(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request.headers.get('origin')) })
}

export type SiteGate =
  | { ok: true; site: SiteChannelRow; origin: string | null }
  | { ok: false; response: NextResponse }

export async function gateSite(
  request: Request,
  key: string,
  bucket: keyof typeof SITE_RATE_LIMITS,
): Promise<SiteGate> {
  const origin = request.headers.get('origin')
  if (!isWellFormedSiteKey(key)) {
    return { ok: false, response: json(origin, { error: 'Site não encontrado' }, 404) }
  }
  const limit = checkRateLimit(`site:${bucket}:${key}:${getClientIp(request)}`, SITE_RATE_LIMITS[bucket])
  if (!limit.success) {
    return { ok: false, response: json(origin, { error: 'Muitas tentativas. Tente de novo em instantes.' }, 429) }
  }
  const site = await loadSiteChannel(supabaseAdmin(), key)
  if (!site) return { ok: false, response: json(origin, { error: 'Site não encontrado' }, 404) }
  const embedded = bucket === 'form' && request.headers.get('x-marketing-form') === '1'
    && origin === new URL(request.url).origin
  if (!embedded && !isOriginAllowed(origin, site.allowed_origins)) {
    return { ok: false, response: json(origin, { error: 'Origem não autorizada' }, 403) }
  }
  return { ok: true, site, origin }
}
