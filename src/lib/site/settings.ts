import { normalizeOrigin } from './public'

// Validação do que a equipe grava num site (tela Configurações → Canais).

export interface SiteChannelInput {
  name?: string
  allowed_origins?: string[]
  form_enabled?: boolean
  chat_enabled?: boolean
  welcome_message?: string | null
}

export type SiteInputResult =
  | { ok: true; value: SiteChannelInput }
  | { ok: false; error: string }

export function parseSiteChannelInput(body: unknown, { requireName }: { requireName: boolean }): SiteInputResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Corpo inválido' }
  const b = body as Record<string, unknown>
  const value: SiteChannelInput = {}

  if (b.name !== undefined || requireName) {
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    if (!name) return { ok: false, error: 'Dê um nome ao site' }
    value.name = name.slice(0, 80)
  }

  if (b.allowed_origins !== undefined) {
    const raw = Array.isArray(b.allowed_origins)
      ? b.allowed_origins
      : typeof b.allowed_origins === 'string'
        ? b.allowed_origins.split(/[\s,]+/)
        : null
    if (!raw) return { ok: false, error: 'Lista de domínios inválida' }
    const origins: string[] = []
    for (const item of raw) {
      if (typeof item !== 'string' || !item.trim()) continue
      const entry = item.trim()
      if (entry.startsWith('*.')) {
        const host = normalizeOrigin(entry.slice(2))
        if (!host) return { ok: false, error: `Domínio inválido: ${entry}` }
        origins.push(`*.${new URL(host).hostname}`)
        continue
      }
      const origin = normalizeOrigin(entry)
      if (!origin) return { ok: false, error: `Domínio inválido: ${entry}` }
      origins.push(origin)
    }
    if (origins.length > 20) return { ok: false, error: 'No máximo 20 domínios' }
    value.allowed_origins = [...new Set(origins)]
  }

  for (const flag of ['form_enabled', 'chat_enabled'] as const) {
    if (b[flag] !== undefined) {
      if (typeof b[flag] !== 'boolean') return { ok: false, error: `${flag} deve ser verdadeiro ou falso` }
      value[flag] = b[flag] as boolean
    }
  }

  if (b.welcome_message !== undefined) {
    if (b.welcome_message !== null && typeof b.welcome_message !== 'string') {
      return { ok: false, error: 'Mensagem de boas-vindas inválida' }
    }
    const msg = (b.welcome_message as string | null)?.trim()
    value.welcome_message = msg ? msg.slice(0, 500) : null
  }

  return { ok: true, value }
}
