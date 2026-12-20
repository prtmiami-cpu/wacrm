import { createHmac, timingSafeEqual } from 'node:crypto'
export const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
export function mac(...parts: string[]) {
  const key = process.env.MARKETING_SECRET || process.env.ENCRYPTION_KEY
  if (!key || key.length < 32) throw new Error('Marketing signing is unavailable')
  return createHmac('sha256', key)
    .update(JSON.stringify(['marketing-v1', ...parts]))
    .digest('base64url')
}
export function ticket(action: string, id: string) {
  return id + '.' + mac(action, id)
}
export function verify(action: string, token: string) {
  const [id] = token.split('.')
  if (!uuid(id)) return null
  const expected = Buffer.from(ticket(action, id)),
    actual = Buffer.from(token)
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? id : null
}
export type Field = { id: string; field_name: string; field_type: string; field_options: unknown }
export function options(field: Field) {
  const fieldOptions = field.field_options as { options?: unknown } | null
  const list = Array.isArray(fieldOptions) ? fieldOptions : fieldOptions?.options
  return Array.isArray(list)
    ? list.filter((value): value is string => typeof value === 'string')
    : []
}
export function fieldsFor(fields: Field[], raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const result: Record<string, string> = {}
  for (const [id, value] of Object.entries(raw)) {
    const field = fields.find((candidate) => candidate.id === id)
    if (!field || typeof value !== 'string' || value.length > 500) return null
    if (!value.trim()) continue
    if (
      (['select', 'dropdown'].includes(field.field_type) || options(field).length) &&
      !options(field).includes(value)
    )
      return null
    if (field.field_type === 'number' && !Number.isFinite(Number(value))) return null
    result[id] = value.trim()
  }
  return result
}
export function attribution(input: unknown, allowed: boolean) {
  const utm: Record<string, string> = {}
  if (allowed && input && typeof input === 'object')
    for (const [key, value] of Object.entries(input)) {
      if (
        /^utm_(source|campaign|medium|term|content)$/.test(key) &&
        typeof value === 'string' &&
        /^[\p{L}\d_.+ -]{1,100}$/u.test(value)
      )
        utm[key] = value
    }
  return utm
}
export function allowedLink(raw: string, hosts: string[]) {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      hosts.includes(url.hostname)
      ? url.href
      : null
  } catch {
    return null
  }
}
