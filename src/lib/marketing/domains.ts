import { Resolver } from 'node:dns/promises'
import { isIPv4 } from 'node:net'
export const validHost = (host: string) =>
  host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}$/.test(host)
export async function inspectDomain(host: string) {
  const dns = new Resolver({ timeout: 2200, tries: 1 })
  const ip = process.env.MARKETING_IP ?? ''
  const selector = process.env.MARKETING_DKIM_SELECTOR || 'default'
  async function txt(name: string) {
    return (await dns.resolveTxt(name).catch(() => [])).map((parts) => parts.join(''))
  }
  const [spf, dkim, dmarc, mx, ptr] = await Promise.all([
    txt(host),
    txt(selector + '._domainkey.' + host),
    txt('_dmarc.' + host),
    dns.resolveMx(host).catch(() => []),
    isIPv4(ip) ? dns.reverse(ip).catch(() => []) : [],
  ])
  const reverse = ptr.find((n) => n.endsWith('.' + host.split('.').slice(1).join('.')))
  const addresses: string[] = reverse ? await dns.resolve4(reverse).catch(() => []) : []
  const policy = spf.filter((s) => /^v=spf1/i.test(s))
  return {
    SPF: isIPv4(ip) && policy.length === 1 && policy[0].trim() === 'v=spf1 ip4:' + ip + ' -all',
    DKIM: dkim.some((x) => /\bp=\s*[a-z0-9+/]+/i.test(x)),
    DMARC: dmarc.some(
      (x) => /^v=DMARC1;\s*p=(none|quarantine|reject)\b/i.test(x) && /rua=mailto:/i.test(x)
    ),
    MX: mx.some((x) => !!x.exchange),
    PTR: addresses.includes(ip),
  }
}
// Explicitly scope this deployment's transport to its verified account and host.
export function permitted(a: string, host: string, env = process.env) {
  return (
    env.MARKETING_CONTRACT_APPROVED === 'true' &&
    env.MARKETING_ACCOUNT_ID === a &&
    env.MARKETING_HOST === host &&
    env.MARKETING_TECHNICAL_APPROVAL === 'true' &&
    env.SMTP_PORT === '587' &&
    !!env.SMTP_HOST &&
    !!env.SMTP_USER &&
    !!env.SMTP_PASS &&
    !!env.BOUNCE_IMAP_HOST &&
    !!env.BOUNCE_IMAP_USER &&
    !!env.BOUNCE_IMAP_PASS &&
    !!env.NEXT_PUBLIC_SITE_URL?.startsWith('https://') &&
    Math.abs(Date.now() - Date.parse(env.MARKETING_REPUTATION_CHECKED_AT || '')) < 86400000
  )
}
