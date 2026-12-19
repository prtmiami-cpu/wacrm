import { timingSafeEqual } from 'node:crypto'

/**
 * Asaas sends the token configured on the webhook in the
 * `asaas-access-token` header. ASAAS_WEBHOOK_TOKEN must match it.
 */
export type WebhookAuthResult = 'ok' | 'unauthorized' | 'unconfigured'

export function checkAsaasWebhookAuth(
  request: Request,
  expected: string | undefined = process.env.ASAAS_WEBHOOK_TOKEN,
): WebhookAuthResult {
  const secret = expected?.trim()
  if (!secret) return 'unconfigured'
  const supplied = request.headers.get('asaas-access-token') ?? ''
  const a = Buffer.from(supplied)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'unauthorized'
}
