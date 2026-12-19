import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig } from './config'
import { AI_PROVIDER_DEFAULT_MODEL } from './defaults'
import type { AiConfig, AiProvider } from './types'

// ============================================================
// Platform AI key (Replika v2: AI is included in the plan).
//
// When an account has not set up its own provider key, the copilot
// features (reply draft, conversation summary) use the platform's key
// from the environment instead. Auto-reply stays opt-in per account
// through Settings → AI, so it never starts answering customers on
// its own just because the platform key exists.
//
//   PLATFORM_AI_PROVIDER  openai | anthropic   (default: anthropic)
//   PLATFORM_AI_API_KEY   the key (server-only, never NEXT_PUBLIC_)
//   PLATFORM_AI_MODEL     optional; defaults to the provider default
// ============================================================

const PLATFORM_PROVIDERS: readonly AiProvider[] = ['openai', 'anthropic']

export function platformAiConfig(
  env: Record<string, string | undefined> = process.env,
): AiConfig | null {
  const apiKey = env.PLATFORM_AI_API_KEY?.trim()
  if (!apiKey) return null
  const raw = (env.PLATFORM_AI_PROVIDER ?? 'anthropic').trim() as AiProvider
  if (!PLATFORM_PROVIDERS.includes(raw)) {
    console.error(`[ai platform] unsupported PLATFORM_AI_PROVIDER "${raw}"; platform AI disabled`)
    return null
  }
  return {
    provider: raw,
    model: env.PLATFORM_AI_MODEL?.trim() || AI_PROVIDER_DEFAULT_MODEL[raw],
    baseUrl: null,
    apiKey,
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 0,
    handoffAgentId: null,
    embeddingsApiKey: null,
  }
}

/**
 * The account's own active AI config, or the platform's when the
 * account has none. Throws like `loadAiConfig` when a stored key can't
 * be decrypted, so that problem still surfaces instead of being masked
 * by the fallback.
 */
export async function loadCopilotAiConfig(
  db: SupabaseClient,
  accountId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<AiConfig | null> {
  const own = await loadAiConfig(db, accountId)
  return own ?? platformAiConfig(env)
}
