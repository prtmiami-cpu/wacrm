import { describe, expect, it, vi } from 'vitest'

vi.mock('./config', () => ({ loadAiConfig: vi.fn() }))

import { loadAiConfig } from './config'
import { loadCopilotAiConfig, platformAiConfig } from './platform'
import type { SupabaseClient } from '@supabase/supabase-js'

const db = {} as SupabaseClient

describe('platformAiConfig', () => {
  it('is off without a key', () => {
    expect(platformAiConfig({})).toBeNull()
    expect(platformAiConfig({ PLATFORM_AI_API_KEY: '  ' })).toBeNull()
  })

  it('defaults to anthropic and its default model, with auto-reply off', () => {
    const cfg = platformAiConfig({ PLATFORM_AI_API_KEY: 'k' })
    expect(cfg?.provider).toBe('anthropic')
    expect(cfg?.model).toBeTruthy()
    expect(cfg?.autoReplyEnabled).toBe(false)
  })

  it('honours provider and model, and rejects unsupported providers', () => {
    expect(
      platformAiConfig({ PLATFORM_AI_API_KEY: 'k', PLATFORM_AI_PROVIDER: 'openai', PLATFORM_AI_MODEL: 'm' }),
    ).toMatchObject({ provider: 'openai', model: 'm' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(platformAiConfig({ PLATFORM_AI_API_KEY: 'k', PLATFORM_AI_PROVIDER: 'other' })).toBeNull()
  })
})

describe('loadCopilotAiConfig', () => {
  it("prefers the account's own config", async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce({ provider: 'openai', apiKey: 'own' } as never)
    expect((await loadCopilotAiConfig(db, 'a', { PLATFORM_AI_API_KEY: 'p' }))?.apiKey).toBe('own')
  })

  it('falls back to the platform key', async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce(null)
    expect((await loadCopilotAiConfig(db, 'a', { PLATFORM_AI_API_KEY: 'p' }))?.apiKey).toBe('p')
  })

  it('does not mask an undecryptable stored key', async () => {
    vi.mocked(loadAiConfig).mockRejectedValueOnce(new Error('decrypt'))
    await expect(loadCopilotAiConfig(db, 'a', { PLATFORM_AI_API_KEY: 'p' })).rejects.toThrow('decrypt')
  })
})
