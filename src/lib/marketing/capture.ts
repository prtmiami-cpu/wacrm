import { supabaseAdmin } from '@/lib/channels/admin-client'
import { formatFormMessage, type FormSubmission } from '@/lib/site/public'
import { json } from '@/lib/site/http'
import type { SiteChannelRow } from '@/lib/site/service'
import { fieldsFor, mac, attribution, uuid } from './core'

export async function capture(
  site: SiteChannelRow,
  origin: string | null,
  form: FormSubmission,
  b: Record<string, unknown>,
  ip: string
) {
  const { asset, requestId } = b
  const invalid = () => json(origin, { error: 'Confira os campos e tente novamente.' }, 422)
  if (!origin || !uuid(asset) || !uuid(requestId)) return invalid()
  const db = supabaseAdmin(),
    a = site.account_id
  const { data: f } = await db
    .from('mkt_assets')
    .select('settings')
    .eq('id', asset)
    .eq('account_id', a)
    .eq('site_channel_id', site.id)
    .eq('status', 'published')
    .eq('kind', 'form')
    .maybeSingle()
  if (!f) return json(origin, { error: 'Oferta indisponível' }, 404)
  const fields = fieldsFor(f.settings.fields, b.fields ?? {})
  const phone = form.phone?.replace(/\D/g, '') || null
  const consent = {
    email: b.allowEmail === true,
    whatsapp: b.allowWhatsApp === true,
    analytics: b.allowAnalytics === true,
  }
  if (!fields || (consent.email && !form.email) || (consent.whatsapp && !phone)) return invalid()
  const body = {
    name: form.name,
    email: form.email,
    phone,
    fields,
    consent,
    utm: attribution(b.utm, consent.analytics),
    summary: formatFormMessage({ ...form, extra: {}, pageUrl: null }, f.settings.title),
    address: {
      email: form.email ? mac(a, 'email', form.email) : null,
      whatsapp: phone ? mac(a, 'phone', phone) : null,
      analytics: mac(a, 'analytics', requestId),
    },
  }
  const { data, error } = await db.rpc('mkt_capture', {
    a,
    site: site.id,
    asset,
    req: requestId,
    body: { ...body, ip: mac(a, site.id, ip) },
    fingerprint: mac(asset, JSON.stringify(body)),
  })
  if (error) return json(origin, { error: 'Falha na captura. Tente novamente.' }, 503)
  if (data === 'limited') {
    const res = json(origin, { error: 'Aguarde um minuto.' }, 429)
    res.headers.set('Retry-After', '60')
    return res
  }
  if (data === 'conflict')
    return json(origin, { error: 'O envio já foi registrado com outros dados.' }, 409)
  if (data === 'blocked') return json(origin, { error: 'Envio indisponível.' }, 403)
  return json(origin, { ok: true }, 202)
}
