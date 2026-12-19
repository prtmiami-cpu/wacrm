import { validHost } from '@/lib/marketing/domains'
import { authenticatedDomains } from '@/lib/marketing/brevo'
import { writeDashboard, badRequest, trimmed } from '@/lib/marketing/dashboard'
export async function POST(request: Request) {
  return writeDashboard(request, 'admin', async ({ db, accountId, body }) => {
    const host = trimmed(body.host, 254).toLowerCase()
    if (!validHost(host)) return badRequest()
    const { data: old, error: lookupError } = await db
      .from('mkt_domains')
      .select('id,status,email_provider')
      .eq('account_id', accountId)
      .eq('purpose', 'email')
      .eq('host', host)
      .maybeSingle()
    if (lookupError) return badRequest(503)
    const approved = old?.email_provider === 'brevo'
    const diagnostics = { Brevo: approved && (await authenticatedDomains()).has(host) }
    const status = old?.status === 'paused' ? 'paused' : diagnostics.Brevo ? 'verified' : 'pending'
    const values = { status, diagnostics, checked_at: new Date().toISOString() }
    const query = old
      ? db.from('mkt_domains').update(values).eq('id', old.id).eq('account_id', accountId)
      : db.from('mkt_domains').insert({ ...values, account_id: accountId, host, purpose: 'email' })
    const { data, error } = await query.select('id,status,diagnostics').single()
    return error ? badRequest(409) : Response.json(data)
  })
}
