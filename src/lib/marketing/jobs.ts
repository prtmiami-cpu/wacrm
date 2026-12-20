import type { SupabaseClient } from '@supabase/supabase-js'
import { MarketingCronError, logMarketingFailure } from './cron-error'
import { mac } from './core'
import { allowed, authenticatedDomains, brevoTransport, type Sender } from './brevo'
import { letter, classify, type EmailTransport } from './mail'
export async function drain(
  db: SupabaseClient,
  accountId: string,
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
    .eq('account_id', accountId)
    .eq('mkt_campaigns.domain_id', domain)
    .eq('status', 'queued')
    .lte('due_at', new Date().toISOString())
    .order('due_at')
    .limit(8)
  if (error) throw new MarketingCronError('QUEUE_LOOKUP', accountId)
  let sent = 0
  for (const delivery of queue) {
    if (Date.now() >= deadline) break
    const single = <T>(relation: T | T[]) => (Array.isArray(relation) ? relation[0] : relation)
    const email = single(delivery.contacts)?.email?.trim().toLowerCase()
    const blocks = single(single(delivery.mkt_campaigns)?.mkt_assets)?.blocks
    if (!email || mac(accountId, 'email', email) !== delivery.recipient_hmac || !blocks) {
      await db
        .from('mkt_deliveries')
        .update({ status: 'blocked', error_code: 'changed' })
        .eq('account_id', accountId)
        .eq('id', delivery.id)
        .eq('status', 'queued')
      continue
    }
    const { data: consent } = await db
      .from('mkt_permissions')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', delivery.contact_id)
      .eq('channel', 'analytics')
      .eq('status', 'granted')
      .contains('proof', { submission: single(delivery.mkt_permissions).proof.submission })
      .maybeSingle()
    const message = letter(
      delivery,
      host,
      email,
      new URL(process.env.NEXT_PUBLIC_SITE_URL!).origin,
      blocks.welcome,
      !!consent,
      blocks.links ?? []
    )
    const { data: reserved, error: err } = await db.rpc('mkt_brevo_reserve', {
      a: accountId,
      domain,
      target: delivery.id,
      msg: message.messageId,
      verp: mac('verp', mac('return', delivery.id)),
    })
    if (err) throw new MarketingCronError('RESERVATION', accountId)
    if (!reserved) continue
    let status = 'accepted',
      reason: string | null = null,
      minutes = 0
    let receipt: string | undefined
    try {
      receipt = await transport.send(message)
      sent++
    } catch (error) {
      const result = classify(error, delivery.attempts + 1)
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
      .eq('account_id', accountId)
      .eq('id', delivery.id)
      .eq('status', 'leased')
    if (saved.error) throw new MarketingCronError('DISPATCH_RESULT', accountId)
    await db.from('mkt_events').insert({
      account_id: accountId,
      contact_id: delivery.contact_id,
      delivery_id: delivery.id,
      kind: status,
      occurred_at: new Date().toISOString(),
      event_key: delivery.id + ':' + delivery.attempts,
      attributes: { reason },
    })
    if (reason === 'hard_bounce')
      await db.rpc('mkt_feedback', { target: delivery.id, event_id: 'smtp:' + delivery.id, reason })
    if (reason === 'quota' || reason === 'auth') {
      await db
        .from('mkt_domains')
        .update(reason === 'quota' ? { paused_until: retry } : { status: 'paused' })
        .eq('account_id', accountId)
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
  if (error) throw new MarketingCronError('SENDER_LOOKUP')
  if (!senders?.length) return
  const verified = await authenticatedDomains().catch(() => {
    logMarketingFailure(new MarketingCronError('DOMAIN_VERIFICATION'))
    return null
  })
  for (const sender of senders as Sender[]) {
    if (Date.now() >= deadline) break
    try {
      await runAccount(db, sender, verified, deadline)
    } catch (error) {
      if (error instanceof MarketingCronError) throw error
      throw new MarketingCronError('ACCOUNT_PROCESSING', sender.account_id)
    }
  }
}
async function runAccount(
  db: SupabaseClient,
  sender: Sender,
  verified: Set<string> | null,
  deadline: number
) {
  const accountId = sender.account_id
  const now = Date.now()
  await db
    .from('mkt_counters')
    .delete()
    .eq('account_id', accountId)
    .like('bucket', 'capture:%')
    .lt('period_start', new Date(now - 3600000).toISOString())
  await db
    .from('mkt_events')
    .delete()
    .eq('account_id', accountId)
    .lt('occurred_at', new Date(now - 180 * 86400000).toISOString())
  await db
    .from('mkt_permissions')
    .update({ status: 'expired' })
    .eq('account_id', accountId)
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
  await db
    .from('mkt_deliveries')
    .update({ status: 'unknown', error_code: 'lease_timeout' })
    .eq('account_id', accountId)
    .eq('status', 'leased')
    .lt('lease_until', new Date().toISOString())
  if (!verified) return
  const diagnostics = { Brevo: verified.has(sender.host) }
  const status = sender.status === 'paused' ? 'paused' : diagnostics.Brevo ? 'verified' : 'pending'
  const checked_at = new Date().toISOString()
  const { data: current, error } = await db
    .from('mkt_domains')
    .update({ status, diagnostics, checked_at })
    .eq('id', sender.id)
    .eq('account_id', accountId)
    .eq('host', sender.host)
    .eq('status', sender.status)
    .eq('email_provider', 'brevo')
    .select('*')
    .maybeSingle()
  if (error) {
    logMarketingFailure(new MarketingCronError('DOMAIN_UPDATE', accountId))
    return
  }
  if (!current || !allowed(current)) return
  await drain(db, accountId, current.id, current.host, brevoTransport(current), deadline)
}
