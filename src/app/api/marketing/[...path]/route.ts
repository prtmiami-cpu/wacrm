import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { uuid, mac } from '@/lib/marketing/core'
import { validHost } from '@/lib/marketing/domains'
import { authenticatedDomains } from '@/lib/marketing/brevo'
type Context = { params: Promise<{ path: string[] }> }
const bad = (status = 422) =>
  Response.json({ error: 'Confira as permissões, o domínio e os campos obrigatórios.' }, { status })
const str = (x: unknown, max = 120) => (typeof x === 'string' ? x.trim().slice(0, max) : '')
export async function GET(_req: Request, { params }: Context) {
  const { path } = await params
  try {
    const db = supabaseAdmin()
    const { accountId: a } = await requireRole('viewer')
    if (path[0] === 'contacts' && uuid(path[1]) && path[2] === 'events') {
      const { data, error } = await db
        .from('mkt_events')
        .select('kind,occurred_at,attributes')
        .eq('account_id', a)
        .eq('contact_id', path[1])
        .order('occurred_at', { ascending: false })
        .limit(50)
      return error ? bad(503) : Response.json(data)
    }
    if (path[0] === 'reports') {
      const counts = await Promise.all(
        ['accepted', 'queued', 'failed', 'unknown', 'blocked'].map(async (status) => {
          const { count, error } = await db
            .from('mkt_deliveries')
            .select('id', { head: true, count: 'exact' })
            .eq('account_id', a)
            .eq('status', status)
          if (error) throw new Error('Reporting unavailable')
          return [status, count]
        })
      )
      return Response.json(Object.fromEntries(counts))
    }
    return bad(404)
  } catch (e) {
    return toErrorResponse(e)
  }
}
export async function POST(req: Request, { params }: Context) {
  const { path } = await params
  if (
    req.headers.get('origin') !== new URL(req.url).origin ||
    !req.headers.get('content-type')?.includes('application/json')
  )
    return bad(403)
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return bad()
  const db = supabaseAdmin()
  try {
    const privacy = path.join('/') === 'privacy/requests'
    const { accountId: a, userId: actor } = await requireRole(privacy ? 'owner' : 'admin')
    if (privacy) {
      if (!uuid(body.contact) || !str(body.protocol) || body.verified !== true) return bad()
      if (body.action === 'export') {
        const tables = [
          'contacts',
          'form_submissions',
          'mkt_permissions',
          'mkt_events',
          'mkt_deliveries',
        ]
        const rows = await Promise.all(
          tables.map(async (name) => {
            const { data, error } = await db
              .from(name)
              .select('*')
              .eq('account_id', a)
              .eq(name === 'contacts' ? 'id' : 'contact_id', body.contact)
            if (error) throw new Error('Falha na exportação')
            return [
              name,
              data.map((row) =>
                Object.fromEntries(
                  Object.entries(row).filter(([k]) => !/(hash|hmac|digest|token)/.test(k))
                )
              ),
            ]
          })
        )
        return Response.json(Object.fromEntries(rows))
      }
      if (body.action !== 'erase' || body.retentionCleared !== true) return bad()
      const receipt = mac(a, 'erase', str(body.protocol))
      const { data, error } = await db.rpc('mkt_forget', {
        a,
        target: body.contact,
        actor,
        receipt,
      })
      return error ? bad(409) : data ? Response.json({ receipt }) : bad(404)
    }
    if (!(await db.rpc('mkt_writable', { a })).data) return bad(403)
    if (path.join('/') === 'domains') {
      const host = str(body.host, 254).toLowerCase()
      if (!validHost(host)) return bad()
      const { data: old, error: lookupError } = await db
        .from('mkt_domains')
        .select('id,status,email_provider')
        .eq('account_id', a)
        .eq('purpose', 'email')
        .eq('host', host)
        .maybeSingle()
      if (lookupError) return bad(503)
      const approved = old?.email_provider === 'brevo'
      const diagnostics = { Brevo: approved && (await authenticatedDomains()).has(host) }
      const status =
        old?.status === 'paused' ? 'paused' : diagnostics.Brevo ? 'verified' : 'pending'
      const values = { status, diagnostics, checked_at: new Date().toISOString() }
      const q = old
        ? db.from('mkt_domains').update(values).eq('id', old.id).eq('account_id', a)
        : db.from('mkt_domains').insert({ ...values, account_id: a, host, purpose: 'email' })
      const { data, error } = await q.select('id,status,diagnostics').single()
      return error ? bad(409) : Response.json(data)
    }
    if (path.join('/') === 'assets') {
      const { site, pipeline, stage, domain, seller } = body
      const title = str(body.title),
        terms = str(body.terms, 1000),
        welcome = str(body.welcome, 4000),
        slug = str(body.slug, 81)
      if (
        ![site, pipeline, stage, domain].every(uuid) ||
        (seller && !uuid(seller)) ||
        !title ||
        !terms ||
        !welcome ||
        !/^[-a-z0-9]{3,80}$/.test(slug) ||
        !Array.isArray(body.fields) ||
        !body.fields.every(uuid) ||
        body.fields.length > 20
      )
        return bad()
      const { data: fields } = await db
        .from('custom_fields')
        .select('id,field_name,field_type,field_options')
        .eq('account_id', a)
        .in('id', body.fields)
      if (fields?.length !== body.fields.length) return bad()
      const { data, error } = await db
        .from('mkt_assets')
        .insert({
          account_id: a,
          kind: 'form',
          family_id: crypto.randomUUID(),
          revision: 1,
          status: 'draft',
          site_channel_id: site,
          domain_id: domain,
          slug,
          settings: { title, terms, fields, pipeline, stage, seller: seller || null },
          blocks: {
            welcome,
            links: Array.from(new Set(welcome.match(/https:\/\/[^\s<>"']+/g) ?? [])).filter(
              (u) =>
                URL.canParse(u) && !new URL(u).username && !new URL(u).password && !new URL(u).port
            ),
            hosts: Array.from(
              new Set(
                (welcome.match(/https:\/\/[^\s<>"']+/g) ?? [])
                  .filter((u) => URL.canParse(u))
                  .map((u) => new URL(u).hostname)
              )
            ),
          },
        })
        .select('id,settings,blocks')
        .single()
      return error ? bad(409) : Response.json(data)
    }
    if (path[0] === 'assets' && uuid(path[1]) && path[2] === 'publish') {
      const { data, error } = await db.rpc('mkt_publish', { a, asset: path[1], actor })
      if (error) return bad(409)
      const url = new URL('/f/' + data, req.url).href
      return Response.json({
        url,
        embed: '<iframe title="Formulário" width="100%" height="760" src="' + url + '"></iframe>',
      })
    }
    return bad(404)
  } catch (e) {
    return toErrorResponse(e)
  }
}
