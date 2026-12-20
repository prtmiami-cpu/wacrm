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
  const { data: delivery } = await db
    .from('mkt_deliveries')
    .select('account_id,contact_id,campaign_id,permission_id')
    .eq('id', id)
    .maybeSingle()
  if (!delivery) return invalid()
  const { data: permission } = await db
    .from('mkt_permissions')
    .select('proof,status')
    .eq('account_id', delivery.account_id)
    .eq('id', delivery.permission_id)
    .maybeSingle()
  if (!permission || permission.status !== 'granted') return invalid()
  let url: string | null = null
  if (kind === 'c') {
    const { data: campaign } = await db
      .from('mkt_campaigns')
      .select('asset_id')
      .eq('account_id', delivery.account_id)
      .eq('id', delivery.campaign_id)
      .maybeSingle()
    if (!campaign) return invalid()
    const { data: asset } = await db
      .from('mkt_assets')
      .select('blocks')
      .eq('account_id', delivery.account_id)
      .eq('id', campaign.asset_id)
      .maybeSingle()
    url = allowedLink(asset?.blocks.links?.[Number(index)] ?? '', asset?.blocks.hosts ?? [])
    if (!url) return invalid()
  }
  const { data: consent } = await db
    .from('mkt_permissions')
    .select('id')
    .eq('account_id', delivery.account_id)
    .eq('contact_id', delivery.contact_id)
    .eq('channel', 'analytics')
    .eq('status', 'granted')
    .contains('proof', { submission: permission.proof.submission })
    .maybeSingle()
  if (consent)
    await db.from('mkt_events').insert({
      account_id: delivery.account_id,
      contact_id: delivery.contact_id,
      delivery_id: id,
      kind: kind === 'o' ? 'open' : 'click',
      event_key: crypto.randomUUID(),
      occurred_at: new Date().toISOString(),
      attributes: { index },
    })
  return url ? new Response(null, { status: 302, headers: { ...headers, Location: url } }) : pixel()
}
