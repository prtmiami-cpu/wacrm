import { timingSafeEqual, createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mac, ticket, verify, uuid } from './core'
import { validHost } from './domains'
import type { EmailTransport } from './mail'

export interface Sender {
  account_id: string
  id: string
  host: string
  email_provider: string | null
  sender_local: string
  sending_enabled: boolean
  contract_approved: boolean
  technical_approved: boolean
  reputation_checked_at: string | null
  daily_limit: number
  status: string
  checked_at: string | null
}

export function allowed(sender: Sender) {
  const age = Date.now() - Date.parse(sender.reputation_checked_at ?? '')
  const check = Date.now() - Date.parse(sender.checked_at ?? '')
  return (
    process.env.MARKETING_SEND_ENABLED === 'true' &&
    !!process.env.BREVO_API_KEY?.trim() &&
    (process.env.BREVO_WEBHOOK_SECRET?.length ?? 0) >= 32 &&
    !!process.env.NEXT_PUBLIC_SITE_URL?.startsWith('https://') &&
    sender.email_provider === 'brevo' &&
    sender.sending_enabled &&
    sender.contract_approved &&
    sender.technical_approved &&
    sender.status === 'verified' &&
    validHost(sender.host) &&
    /^[a-z0-9][a-z0-9_+-]{0,63}$/.test(sender.sender_local) &&
    age >= 0 &&
    age < 86400000 &&
    check >= 0 &&
    check < 86400000
  )
}
const base = 'https://api.brevo.com/v3/'
function api(path: string, body?: object) {
  const key = process.env.BREVO_API_KEY
  if (!key) throw new Error('Missing provider credentials')
  return fetch(base + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
    headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}
export async function authenticatedDomains(): Promise<Set<string>> {
  const response = await api('senders/domains')
  if (!response.ok) throw new Error('Domain verification unavailable')
  const { domains } = (await response.json()) as {
    domains: { domain_name: string; authenticated: boolean; verified: boolean }[]
  }
  return new Set(
    domains
      .filter((domain) => domain.authenticated === true && domain.verified === true)
      .map((domain) => domain.domain_name.toLowerCase())
  )
}
export function messageId(value: unknown) {
  if (typeof value !== 'string') return null
  const id = value.trim().replace(/^<([^<>]+)>$/, '$1')
  return /^[^\s<>]{1,512}$/.test(id) ? id : null
}
export function brevoTransport(sender: Sender): EmailTransport {
  return {
    async send(mail) {
      const id = mail.messageId.slice(1).split('@')[0]
      if (
        !allowed(sender) ||
        !uuid(id) ||
        mail.messageId !== '<' + id + '@' + sender.host + '>' ||
        mail.from !== 'contato@' + sender.host
      )
        throw new Error('Transport disabled')
      const res = await api('smtp/email', {
        sender: { email: sender.sender_local + '@' + sender.host },
        to: [{ email: mail.to }],
        subject: mail.subject,
        htmlContent: mail.html,
        textContent: mail.text,
        headers: { ...mail.headers, 'X-Mailin-custom': ticket('brevo', id) },
      })
      if (res.status === 429) throw Object.assign(new Error('Quota'), { response: 'rate limit' })
      if (res.status === 401 || res.status === 403)
        throw Object.assign(new Error('Access denied'), { code: 'EAUTH' })
      if (res.status >= 400 && res.status < 500 && res.status !== 408)
        throw Object.assign(new Error('Invalid request'), { responseCode: 500 })
      if (res.status !== 201) throw new Error('Ambiguous provider response')
      const mid = messageId((await res.json()).messageId)
      if (!mid) throw new Error('Missing provider receipt')
      return mid
    },
  }
}

const kinds = new Map(
  Object.entries({
    delivered: 'delivered',
    opened: 'open',
    unique_opened: 'open',
    click: 'click',
    hard_bounce: 'hard_bounce',
    invalid_email: 'hard_bounce',
    soft_bounce: 'soft_bounce',
    spam: 'complaint',
    unsubscribed: 'unsubscribe',
  })
)
export function authorized(header: string | null) {
  const secret = process.env.BREVO_WEBHOOK_SECRET
  if (!secret || secret.length < 32 || !header) return false
  const want = Buffer.from('Bearer ' + secret),
    got = Buffer.from(header)
  return want.length === got.length && timingSafeEqual(want, got)
}
export async function receive(db: SupabaseClient, body: Record<string, unknown>) {
  if (typeof body.event !== 'string') return false
  const kind = kinds.get(body.event)
  const mid = messageId(body['message-id'])
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!kind || !mid || !email || email.length > 320) return false
  const token = body['X-Mailin-custom']
  const signed = typeof token === 'string' ? verify('brevo', token) : null
  // A signed correlation can arrive before the POST receipt. Otherwise only
  // an already persisted provider message ID can identify the delivery.
  const { data: delivery, error } = await db
    .from('mkt_deliveries')
    .select('id,account_id,brevo_message_id')
    .eq(signed ? 'id' : 'brevo_message_id', signed ?? mid)
    .maybeSingle()
  if (error) throw new Error('Lookup unavailable')
  if (!delivery || (delivery.brevo_message_id && delivery.brevo_message_id !== mid)) return false
  const stamp = Number(body.ts_event ?? body.ts)
  if (!Number.isSafeInteger(stamp) || stamp <= 0 || stamp > Date.now() / 1000 + 300) return false
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        delivery.id,
        mid,
        kind,
        kind === 'click' || kind === 'open' ? [stamp, body.link ?? ''] : null,
      ])
    )
    .digest('hex')
  const result = await db.rpc('mkt_brevo_event', {
    target: delivery.id,
    recipient: mac(delivery.account_id, 'email', email),
    mid,
    kind_in: kind,
    event_id: 'brevo:' + key,
    happened: new Date(stamp * 1000).toISOString(),
  })
  if (result.error) throw new Error('Event unavailable')
  return result.data === true
}
