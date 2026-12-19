import type { SupabaseClient } from '@supabase/supabase-js'
import { uuid, mac } from './core'
import { inspectDomain, permitted } from './domains'
import { letter, readMailbox, smtpTransport, classify, type EmailTransport } from './mail'
export async function drain(
  db: SupabaseClient,
  a: string,
  domain: string,
  host: string,
  transport: EmailTransport,
  daily: number
) {
  const start = Date.now()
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
    if (Date.now() - start > 26000) break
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
    const { data: reserved, error: err } = await db.rpc('mkt_reserve', {
      a,
      domain,
      daily,
      target: d.id,
      msg: m.messageId,
      verp: mac('verp', mac('return', d.id)),
    })
    if (err) throw new Error('Reservation unavailable')
    if (!reserved) continue
    let status = 'accepted',
      reason: string | null = null,
      minutes = 0
    try {
      await transport.send(m)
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
        lease_until: null,
        due_at: retry,
        ...(status === 'queued' ? { dispatch_started_at: null } : {}),
      })
      .eq('account_id', a)
      .eq('id', d.id)
      .eq('status', 'leased')
    if (saved.error) throw new Error('Unconfirmed dispatch')
    await db
      .from('mkt_events')
      .insert({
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
  const a = process.env.MARKETING_ACCOUNT_ID,
    host = process.env.MARKETING_HOST
  if (!uuid(a) || !host) return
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
  const { data: d } = await db
    .from('mkt_domains')
    .select('id,status,checked_at')
    .eq('account_id', a)
    .eq('host', host)
    .eq('purpose', 'email')
    .maybeSingle()
  if (!d) return
  await db
    .from('mkt_deliveries')
    .update({ status: 'unknown', error_code: 'lease_timeout' })
    .eq('account_id', a)
    .eq('status', 'leased')
    .lt('lease_until', new Date().toISOString())
  if (!d.checked_at || Date.parse(d.checked_at) < now - 86400000) {
    const diagnostics = await inspectDomain(host)
    const status =
      d.status === 'paused'
        ? 'paused'
        : Object.values(diagnostics).every(Boolean) && permitted(a, host)
          ? 'verified'
          : 'pending'
    await db
      .from('mkt_domains')
      .update({ status, diagnostics, checked_at: new Date().toISOString() })
      .eq('account_id', a)
      .eq('id', d.id)
  }
  if (process.env.BOUNCE_IMAP_HOST && process.env.BOUNCE_IMAP_USER && process.env.BOUNCE_IMAP_PASS)
    await readMailbox(db, a, host)
  if (!permitted(a, host) || d.status !== 'verified') return
  const daily = Number(process.env.MARKETING_DAILY_LIMIT || 50)
  if (!Number.isInteger(daily) || daily < 1 || daily > 10800) return
  await drain(db, a, d.id, host, smtpTransport(), daily)
}
