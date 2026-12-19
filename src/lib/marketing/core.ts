import { createHmac, timingSafeEqual } from 'node:crypto'
export const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v)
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
export function options(f: Field) {
  const x = f.field_options as { options?: unknown } | null
  const list = Array.isArray(x) ? x : x?.options
  return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
}
export function fieldsFor(fields: Field[], raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const result: Record<string, string> = {}
  for (const [id, v] of Object.entries(raw)) {
    const f = fields.find((x) => x.id === id)
    if (!f || typeof v !== 'string' || v.length > 500) return null
    if (!v.trim()) continue
    if (
      (['select', 'dropdown'].includes(f.field_type) || options(f).length) &&
      !options(f).includes(v)
    )
      return null
    if (f.field_type === 'number' && !Number.isFinite(Number(v))) return null
    result[id] = v.trim()
  }
  return result
}
export function attribution(input: unknown, allowed: boolean) {
  const utm: Record<string, string> = {}
  if (allowed && input && typeof input === 'object')
    for (const [k, v] of Object.entries(input)) {
      if (
        /^utm_(source|campaign|medium|term|content)$/.test(k) &&
        typeof v === 'string' &&
        /^[\p{L}\d_.+ -]{1,100}$/u.test(v)
      )
        utm[k] = v
    }
  return utm
}
export function allowedLink(raw: string, hosts: string[]) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      hosts.includes(u.hostname)
      ? u.href
      : null
  } catch {
    return null
  }
}
