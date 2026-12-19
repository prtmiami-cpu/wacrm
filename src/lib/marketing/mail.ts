import { createTransport } from 'nodemailer'
import { ImapFlow } from 'imapflow'
import { mac, ticket } from './core'
import type { SupabaseClient } from '@supabase/supabase-js'
export interface Letter {
  from: string
  to: string
  messageId: string
  subject: string
  text: string
  html: string
  headers: Record<string, string>
  envelope: { from: string; to: string }
}
export interface EmailTransport {
  send(mail: Letter): Promise<string>
}
export function smtpTransport(): EmailTransport {
  const smtp = createTransport({
    host: process.env.SMTP_HOST,
    port: 587,
    secure: false,
    requireTLS: true,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    logger: false,
    debug: false,
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 6000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  return {
    async send(mail) {
      return (await smtp.sendMail(mail)).messageId
    },
  }
}
const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export function letter(
  d: { id: string; permission_id: string; mail_kind: string },
  host: string,
  to: string,
  base: string,
  welcome: string,
  analytics: boolean,
  links: string[]
): Letter {
  const leave = ticket('unsubscribe', d.permission_id)
  const unsub = base + '/preferences/' + leave
  const confirm = d.mail_kind === 'confirm'
  const text = confirm
    ? 'Confirme sua inscrição em até 24 horas: ' +
      base +
      '/preferences/' +
      ticket('confirm', d.permission_id)
    : welcome
  let html = esc(text).replaceAll('\n', '<br>')
  if (confirm)
    html =
      '<a href="' +
      esc(base + '/preferences/' + ticket('confirm', d.permission_id)) +
      '">Confirmar inscrição</a>'
  else if (analytics) {
    for (const [i, url] of links.entries())
      html = html.replaceAll(
        esc(url),
        '<a href="' + base + '/t/c/' + i + '~' + ticket('c' + i, d.id) + '">' + esc(url) + '</a>'
      )
    html += '<img alt="" width="1" height="1" src="' + base + '/t/o/0~' + ticket('o0', d.id) + '">'
  }
  return {
    from: 'contato@' + host,
    to,
    messageId: '<' + d.id + '@' + host + '>',
    subject: confirm ? 'Confirme sua inscrição' : 'Boas-vindas',
    text: text + '\n\nDescadastrar: ' + unsub,
    html: html + '<p><a href="' + unsub + '">Descadastrar</a></p>',
    headers: {
      'List-Unsubscribe': '<' + base + '/api/marketing/preferences/' + leave + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    envelope: { from: 'b+' + mac('return', d.id) + '@' + host, to },
  }
}
export function classify(error: unknown, attempt: number) {
  const e = error as { responseCode?: number; response?: string; code?: string }
  const code = e?.responseCode ?? 0
  const quota = /hourly|rate limit|too many messages|limite de envios/i.test(e?.response ?? '')
  if (e?.code === 'EAUTH' || code === 535 || code === 530)
    return { status: 'failed', reason: 'auth', delay: 0 }
  if (!quota && code >= 500)
    return {
      status: 'failed',
      reason: code === 550 && /5\.1\.1/.test(e?.response ?? '') ? 'hard_bounce' : 'rejected',
      delay: 0,
    }
  if (quota || code >= 400 || e?.code === 'EDNS' || e?.code === 'ECONNECTION')
    return {
      status: attempt >= 5 ? 'failed' : 'queued',
      reason: quota ? 'quota' : 'retry',
      delay: quota ? 60 : ([1, 5, 15, 60][attempt - 1] ?? 60),
    }
  return { status: 'unknown', reason: 'ambiguous', delay: 0 }
}
export function parseReport(raw: string, host: string) {
  const id = raw.match(/^Message-ID:\s*(<[^>\r\n]+>)/im)?.[1]
  const ret = raw.match(/^To:\s*[^\r\n]*?b\+([\w-]{43})@([\w.-]+)/im)
  if (!id || !ret || ret[2].toLowerCase() !== host) return null
  let reason = ''
  if (
    /^Content-Type:\s*message\/feedback-report/im.test(raw) &&
    /^Feedback-Type:\s*abuse/im.test(raw)
  )
    reason = 'complaint'
  else if (/^Content-Type:\s*message\/delivery-status/im.test(raw)) {
    const code = raw.match(/^Status:\s*([45])\.\d+\.\d+/im)?.[1]
    if (code) reason = code === '5' ? 'hard_bounce' : 'soft_bounce'
  }
  return reason ? { reason, hash: mac('verp', ret[1]), key: mac('dsn', id) } : null
}
export async function readMailbox(db: SupabaseClient, a: string, host: string) {
  const client = new ImapFlow({
    host: process.env.BOUNCE_IMAP_HOST!,
    port: 993,
    secure: true,
    auth: { user: process.env.BOUNCE_IMAP_USER!, pass: process.env.BOUNCE_IMAP_PASS! },
    logger: false,
    connectionTimeout: 4000,
    socketTimeout: 7000,
  })
  client.on('error', () => {})
  await client.connect()
  try {
    await client.mailboxOpen('INBOX')
    const ids = await client.search({ all: true }, { uid: true })
    if (!ids) return
    for (const uid of ids.slice(0, 50)) {
      const m = await client.fetchOne(String(uid), { source: { maxLength: 128000 } }, { uid: true })
      const report = m && m.source ? parseReport(m.source.toString(), host) : null
      let folder = 'Revisar'
      if (report) {
        const { data: d, error } = await db
          .from('mkt_deliveries')
          .select('id')
          .eq('account_id', a)
          .eq('verp_hash', report.hash)
          .maybeSingle()
        if (error) throw new Error('Mailbox lookup failed')
        if (d) {
          const result = await db.rpc('mkt_feedback', {
            target: d.id,
            event_id: report.key,
            reason: report.reason,
          })
          if (result.error) throw new Error('Feedback unavailable')
          folder = 'Processados'
        }
      }
      await client.messageMove(String(uid), folder, { uid: true })
    }
    if (ids.length > 50) throw new Error('Mailbox backlog')
  } finally {
    await client.logout()
  }
}
