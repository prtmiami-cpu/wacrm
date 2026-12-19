import crypto from 'node:crypto'

// ------------------------------------------------------------
// Regras puras do formulário e do chat do site (RF12).
// ------------------------------------------------------------

export const SITE_KEY_PREFIX = 'site_'

export function generateSiteKey(): string {
  return SITE_KEY_PREFIX + crypto.randomBytes(18).toString('base64url')
}

export function isWellFormedSiteKey(key: unknown): key is string {
  return typeof key === 'string' && /^site_[A-Za-z0-9_-]{16,64}$/.test(key)
}

/** Token do visitante do chat. Só o hash vai para o banco. */
export function generateVisitorToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashVisitorToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

/**
 * Normaliza uma origem digitada pela equipe ("https://loja.com.br/",
 * "loja.com.br") para o formato do cabeçalho Origin ("https://loja.com.br").
 * Devolve null quando não dá para entender.
 */
export function normalizeOrigin(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * A origem do pedido pode usar o site? Lista vazia = qualquer origem (útil
 * para testar; a tela avisa). Entradas "*.dominio.com" aceitam subdomínios.
 */
export function isOriginAllowed(origin: string | null, allowed: string[] | null | undefined): boolean {
  const list = (allowed ?? []).map((o) => o.trim()).filter(Boolean)
  if (list.length === 0) return true
  if (!origin) return false
  let host: string
  let normalized: string
  try {
    const url = new URL(origin)
    host = url.hostname
    normalized = url.origin
  } catch {
    return false
  }
  return list.some((entry) => {
    if (entry.startsWith('*.')) {
      const base = entry.slice(2).toLowerCase()
      return host === base || host.endsWith(`.${base}`)
    }
    return normalizeOrigin(entry) === normalized
  })
}

export function corsHeaders(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Visitor-Token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

// ------------------------------------------------------------
// Formulário
// ------------------------------------------------------------

export const FORM_LIMITS = {
  name: 120,
  email: 254,
  phone: 32,
  message: 4000,
  extraFields: 20,
  extraKey: 60,
  extraValue: 1000,
} as const

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Campo-isca: invisível para pessoas, robôs costumam preencher. */
export const HONEYPOT_FIELD = 'website'
const RESERVED = new Set(['name', 'nome', 'email', 'e-mail', 'phone', 'telefone', 'whatsapp', 'message', 'mensagem', HONEYPOT_FIELD, 'page_url'])

export interface FormSubmission {
  name: string | null
  email: string | null
  phone: string | null
  message: string | null
  extra: Record<string, string>
  pageUrl: string | null
}

export type FormValidation =
  | { ok: true; value: FormSubmission }
  | { ok: false; reason: 'spam' }
  | { ok: false; reason: 'invalid'; errors: string[] }

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  if (!s) return null
  return s.slice(0, max)
}

/**
 * Valida o corpo enviado pelo formulário. Aceita os nomes em português ou
 * inglês (nome/name, telefone/phone/whatsapp, mensagem/message). Exige um
 * jeito de contato: e-mail ou telefone.
 */
export function validateFormSubmission(body: unknown): FormValidation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, reason: 'invalid', errors: ['corpo inválido'] }
  }
  const b = body as Record<string, unknown>
  if (str(b[HONEYPOT_FIELD], 200)) return { ok: false, reason: 'spam' }

  const name = str(b.name ?? b.nome, FORM_LIMITS.name)
  const email = str(b.email ?? b['e-mail'], FORM_LIMITS.email)?.toLowerCase() ?? null
  const phone = str(b.phone ?? b.telefone ?? b.whatsapp, FORM_LIMITS.phone)
  const message = str(b.message ?? b.mensagem, FORM_LIMITS.message)
  const pageUrl = str(b.page_url, 500)

  const errors: string[] = []
  if (email && !EMAIL_RE.test(email)) errors.push('e-mail inválido')
  if (phone && phone.replace(/\D/g, '').length < 8) errors.push('telefone inválido')
  if (!email && !phone) errors.push('informe e-mail ou telefone')
  if (errors.length) return { ok: false, reason: 'invalid', errors }

  const extra: Record<string, string> = {}
  for (const [k, v] of Object.entries(b)) {
    if (RESERVED.has(k.toLowerCase())) continue
    if (Object.keys(extra).length >= FORM_LIMITS.extraFields) break
    const value = str(v, FORM_LIMITS.extraValue)
    if (value) extra[k.slice(0, FORM_LIMITS.extraKey)] = value
  }

  return { ok: true, value: { name, email, phone, message, extra, pageUrl } }
}

/** Texto que entra na conversa para a equipe ler. */
export function formatFormMessage(form: FormSubmission, siteName: string): string {
  const lines = [`📝 Formulário do site (${siteName})`]
  if (form.name) lines.push(`Nome: ${form.name}`)
  if (form.email) lines.push(`E-mail: ${form.email}`)
  if (form.phone) lines.push(`Telefone: ${form.phone}`)
  for (const [k, v] of Object.entries(form.extra)) lines.push(`${k}: ${v}`)
  if (form.message) lines.push('', form.message)
  if (form.pageUrl) lines.push('', `Página: ${form.pageUrl}`)
  return lines.join('\n')
}

// ------------------------------------------------------------
// Chat
// ------------------------------------------------------------

export const CHAT_MESSAGE_MAX = 2000

export function validateChatText(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const t = text.trim()
  if (!t) return null
  return t.slice(0, CHAT_MESSAGE_MAX)
}
