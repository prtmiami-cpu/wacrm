import type { SupabaseClient } from '@supabase/supabase-js'
import { mac } from './core'
import { allowed, authenticatedDomains, brevoTransport, type Sender } from './brevo'
import { letter, classify, type EmailTransport } from './mail'
export async function drain(
  db: SupabaseClient,
  a: string,
  domain: string,
  host: string,
  transport: EmailTransport,
  deadline = Date.now() + 26000
) {
  const { data: queue, error } = await db
    .from('mkt_deliveries')
    .select(
      'id,permission_id,recipient_hmac,attempts,mail_kind,contact_id,contacts(email),mkt_permissions(proof),mkt_campaigns!inner(domain_id,mkt_assets(blocks))'
    )
    .eq('account_id', a)
    .eq('mkt_campaigns.domain_id', domain)
    .eq('status', 'queued')
    .lte('due_at', new Date().toISOString())
    .order('due_at')
    .limit(8)
  if (error) throw new Error('Queue unavailable')
  let sent = 0
  for (const d of queue) {
    if (Date.now() >= deadline) break
    const single = <T>(x: T | T[]) => (Array.isArray(x) ? x[0] : x)
    const email = single(d.contacts)?.email?.trim().toLowerCase()
    const blocks = single(single(d.mkt_campaigns)?.mkt_assets)?.blocks
    if (!email || mac(a, 'email', email) !== d.recipient_hmac || !blocks) {
      await db
        .from('mkt_deliveries')
        .update({ status: 'blocked', error_code: 'changed' })
        .eq('account_id', a)
        .eq('id', d.id)
        .eq('status', 'queued')
      continue
    }
    const { data: consent } = await db
      .from('mkt_permissions')
      .select('id')
      .eq('account_id', a)
      .eq('contact_id', d.contact_id)
      .eq('channel', 'analytics')
      .eq('status', 'granted')
      .contains('proof', { submission: single(d.mkt_permissions).proof.submission })
      .maybeSingle()
    const m = letter(
      d,
      host,
      email,
      new URL(process.env.NEXT_PUBLIC_SITE_URL!).origin,
      blocks.welcome,
      !!consent,
      blocks.links ?? []
    )
    const { data: reserved, error: err } = await db.rpc('mkt_brevo_reserve', {
      a,
      domain,
      target: d.id,
      msg: m.messageId,
      verp: mac('verp', mac('return', d.id)),
    })
    if (err) throw new Error('Reservation unavailable')
    if (!reserved) continue
    let status = 'accepted',
      reason: string | null = null,
      minutes = 0
    let receipt: string | undefined
    try {
      receipt = await transport.send(m)
      sent++
    } catch (error) {
      const result = classify(error, d.attempts + 1)
      status = result.status
      reason = result.reason
      minutes = result.delay
    }
    const retry = new Date(Date.now() + minutes * 60000 + Math.random() * 3000).toISOString()
    const saved = await db
      .from('mkt_deliveries')
      .update({
        status,
        error_code: reason,
        ...(receipt ? { brevo_message_id: receipt } : {}),
        lease_until: null,
        due_at: retry,
        ...(status === 'queued' ? { dispatch_started_at: null } : {}),
      })
      .eq('account_id', a)
      .eq('id', d.id)
      .eq('status', 'leased')
    if (saved.error) throw new Error('Unconfirmed dispatch')
    await db.from('mkt_events').insert({
      account_id: a,
      contact_id: d.contact_id,
      delivery_id: d.id,
      kind: status,
      occurred_at: new Date().toISOString(),
      event_key: d.id + ':' + d.attempts,
      attributes: { reason },
    })
    if (reason === 'hard_bounce')
      await db.rpc('mkt_feedback', { target: d.id, event_id: 'smtp:' + d.id, reason })
    if (reason === 'quota' || reason === 'auth') {
      await db
        .from('mkt_domains')
        .update(reason === 'quota' ? { paused_until: retry } : { status: 'paused' })
        .eq('account_id', a)
        .eq('id', domain)
      break
    }
  }
  return sent
}
export async function marketingCron(db: SupabaseClient) {
  const deadline = Date.now() + 37000
  const { data: senders, error } = await db
    .from('mkt_domains')
    .select('*')
    .eq('purpose', 'email')
    .eq('email_provider', 'brevo')
    .order('checked_at', { nullsFirst: true })
  if (error) throw new Error('Sender lookup failed')
  if (!senders?.length) return
  const verified = await authenticatedDomains().catch(() => null)
  for (const sender of senders as Sender[]) {
    if (Date.now() >= deadline) break
    await runAccount(db, sender, verified, deadline)
  }
}
async function runAccount(
  db: SupabaseClient,
  d: Sender,
  verified: Set<string> | null,
  deadline: number
) {
  const a = d.account_id
  const now = Date.now()
  await db
    .from('mkt_counters')
    .delete()
    .eq('account_id', a)
    .like('bucket', 'capture:%')
    .lt('period_start', new Date(now - 3600000).toISOString())
  await db
    .from('mkt_events')
    .delete()
    .eq('account_id', a)
    .lt('occurred_at', new Date(now - 180 * 86400000).toISOString())
  await db
    .from('mkt_permissions')
    .update({ status: 'expired' })
    .eq('account_id', a)
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
  await db
    .from('mkt_deliveries')
    .update({ status: 'unknown', error_code: 'lease_timeout' })
    .eq('account_id', a)
    .eq('status', 'leased')
    .lt('lease_until', new Date().toISOString())
  if (!verified) return
  const diagnostics = { Brevo: verified.has(d.host) }
  const status = d.status === 'paused' ? 'paused' : diagnostics.Brevo ? 'verified' : 'pending'
  const checked_at = new Date().toISOString()
  const { data: current, error } = await db
    .from('mkt_domains')
    .update({ status, diagnostics, checked_at })
    .eq('id', d.id)
    .eq('account_id', a)
    .eq('host', d.host)
    .eq('status', d.status)
    .eq('email_provider', 'brevo')
    .select('*')
    .maybeSingle()
  if (error || !current || !allowed(current)) return
  await drain(db, a, current.id, current.host, brevoTransport(current), deadline)
}
