import { mac, ticket } from './core'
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
const esc = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export function letter(
  delivery: { id: string; permission_id: string; mail_kind: string },
  host: string,
  to: string,
  base: string,
  welcome: string,
  analytics: boolean,
  links: string[]
): Letter {
  const leave = ticket('unsubscribe', delivery.permission_id)
  const unsub = base + '/preferences/' + leave
  const confirm = delivery.mail_kind === 'confirm'
  const text = confirm
    ? 'Confirme sua inscrição em até 24 horas: ' +
      base +
      '/preferences/' +
      ticket('confirm', delivery.permission_id)
    : welcome
  let html = esc(text).replaceAll('\n', '<br>')
  if (confirm)
    html =
      '<a href="' +
      esc(base + '/preferences/' + ticket('confirm', delivery.permission_id)) +
      '">Confirmar inscrição</a>'
  else if (analytics) {
    for (const [index, url] of links.entries())
      html = html.replaceAll(
        esc(url),
        '<a href="' +
          base +
          '/t/c/' +
          index +
          '~' +
          ticket('c' + index, delivery.id) +
          '">' +
          esc(url) +
          '</a>'
      )
    html +=
      '<img alt="" width="1" height="1" src="' + base + '/t/o/0~' + ticket('o0', delivery.id) + '">'
  }
  return {
    from: 'contato@' + host,
    to,
    messageId: '<' + delivery.id + '@' + host + '>',
    subject: confirm ? 'Confirme sua inscrição' : 'Boas-vindas',
    text: text + '\n\nDescadastrar: ' + unsub,
    html: html + '<p><a href="' + unsub + '">Descadastrar</a></p>',
    headers: {
      'List-Unsubscribe': '<' + base + '/api/marketing/preferences/' + leave + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    envelope: { from: 'b+' + mac('return', delivery.id) + '@' + host, to },
  }
}
export function classify(error: unknown, attempt: number) {
  const failure = error as { responseCode?: number; response?: string; code?: string }
  const code = failure?.responseCode ?? 0
  const quota = /hourly|rate limit|too many messages|limite de envios/i.test(
    failure?.response ?? ''
  )
  if (failure?.code === 'EAUTH' || code === 535 || code === 530)
    return { status: 'failed', reason: 'auth', delay: 0 }
  if (!quota && code >= 500)
    return {
      status: 'failed',
      reason: code === 550 && /5\.1\.1/.test(failure?.response ?? '') ? 'hard_bounce' : 'rejected',
      delay: 0,
    }
  if (quota || code >= 400 || failure?.code === 'EDNS' || failure?.code === 'ECONNECTION')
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
