import { supabaseAdmin } from '@/lib/channels/admin-client'
import { verify, allowedLink } from '@/lib/marketing/core'
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ kind: string; token: string }> }
) {
  const { kind, token } = await params
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
  const pixel = () =>
    new Response(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'), {
      headers: { ...headers, 'Content-Type': 'image/gif' },
    })
  const invalid = () => (kind === 'o' ? pixel() : new Response(null, { status: 404, headers }))
  if (!['o', 'c'].includes(kind)) return invalid()
  const [index, proof] = token.split('~')
  const id = verify(kind + index, proof ?? '')
  if (!id) return invalid()
  const db = supabaseAdmin()
  const { data: d } = await db
    .from('mkt_deliveries')
    .select('account_id,contact_id,campaign_id,permission_id')
    .eq('id', id)
    .maybeSingle()
  if (!d) return invalid()
  const { data: p } = await db
    .from('mkt_permissions')
    .select('proof,status')
    .eq('account_id', d.account_id)
    .eq('id', d.permission_id)
    .maybeSingle()
  if (!p || p.status !== 'granted') return invalid()
  let url: string | null = null
  if (kind === 'c') {
    const { data: c } = await db
      .from('mkt_campaigns')
      .select('asset_id')
      .eq('account_id', d.account_id)
      .eq('id', d.campaign_id)
      .maybeSingle()
    if (!c) return invalid()
    const { data: f } = await db
      .from('mkt_assets')
      .select('blocks')
      .eq('account_id', d.account_id)
      .eq('id', c.asset_id)
      .maybeSingle()
    url = allowedLink(f?.blocks.links?.[Number(index)] ?? '', f?.blocks.hosts ?? [])
    if (!url) return invalid()
  }
  const { data: consent } = await db
    .from('mkt_permissions')
    .select('id')
    .eq('account_id', d.account_id)
    .eq('contact_id', d.contact_id)
    .eq('channel', 'analytics')
    .eq('status', 'granted')
    .contains('proof', { submission: p.proof.submission })
    .maybeSingle()
  if (consent)
    await db
      .from('mkt_events')
      .insert({
        account_id: d.account_id,
        contact_id: d.contact_id,
        delivery_id: id,
        kind: kind === 'o' ? 'open' : 'click',
        event_key: crypto.randomUUID(),
        occurred_at: new Date().toISOString(),
        attributes: { index },
      })
  return url ? new Response(null, { status: 302, headers: { ...headers, Location: url } }) : pixel()
}
