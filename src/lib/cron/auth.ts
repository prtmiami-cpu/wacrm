import { timingSafeEqual } from 'node:crypto'

/**
 * Shared auth for the scheduled endpoints (`/api/automations/cron`,
 * `/api/flows/cron`).
 *
 * Two callers are supported:
 *   - an external pinger sending `x-cron-secret: <secret>` (the
 *     original contract, unchanged);
 *   - Vercel Cron, which can't set custom headers and instead sends
 *     `Authorization: Bearer <CRON_SECRET>`.
 *
 * Accepted secrets are `AUTOMATION_CRON_SECRET` and `CRON_SECRET`
 * (Vercel's conventional name). Operators can set just one of them,
 * or both to the same value.
 */
export type CronAuthResult = 'ok' | 'unauthorized' | 'unconfigured'

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  // Length pre-check is required by timingSafeEqual (throws otherwise)
  // and leaks only the length, which isn't sensitive.
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

export function checkCronAuth(request: Request): CronAuthResult {
  const secrets = [process.env.AUTOMATION_CRON_SECRET, process.env.CRON_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  )
  if (secrets.length === 0) return 'unconfigured'

  const supplied: string[] = []
  const header = request.headers.get('x-cron-secret')
  if (header) supplied.push(header)
  const authorization = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(authorization)
  if (match) supplied.push(match[1].trim())

  for (const value of supplied) {
    for (const secret of secrets) {
      if (safeEqual(value, secret)) return 'ok'
    }
  }
  return 'unauthorized'
}
