import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  conversation: { id: 'conv-1' } as { id: string } | null,
  config: { provider: 'anthropic', model: 'm', apiKey: 'k' } as Record<string, unknown> | null,
  messages: [{ role: 'user', content: 'quero 3 caixas para sexta' }] as unknown[],
  updates: [] as Record<string, unknown>[],
  usage: [] as Record<string, unknown>[],
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'agent',
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: h.conversation, error: null }) }),
        }),
        update: (patch: Record<string, unknown>) => {
          h.updates.push(patch)
          return { eq: async () => ({ error: null }) }
        },
      }),
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

vi.mock('@/lib/ai/platform', () => ({ loadCopilotAiConfig: async () => h.config }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: async () => h.messages }))
vi.mock('@/lib/ai/generate', () => ({
  generateReply: async () => ({ text: '  - Quer 3 caixas\n- Entrega sexta  ', usage: { totalTokens: 10 } }),
}))
vi.mock('@/lib/ai/usage', () => ({
  logAiUsage: async (_db: unknown, args: Record<string, unknown>) => {
    h.usage.push(args)
  },
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/summary', { method: 'POST', body: JSON.stringify(body) }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.conversation = { id: 'conv-1' }
  h.config = { provider: 'anthropic', model: 'm', apiKey: 'k' }
  h.messages = [{ role: 'user', content: 'quero 3 caixas para sexta' }]
  h.updates = []
  h.usage = []
})

describe('POST /api/ai/summary', () => {
  it('summarizes, stores the summary on the conversation and logs usage', async () => {
    const res = await post({ conversation_id: 'conv-1' })
    expect(res.status).toBe(200)
    expect(res.body.summary).toBe('- Quer 3 caixas\n- Entrega sexta')
    expect(h.updates[0]).toMatchObject({ ai_summary: '- Quer 3 caixas\n- Entrega sexta' })
    expect(h.usage[0]).toMatchObject({ mode: 'summary', conversationId: 'conv-1' })
  })

  it('requires a conversation id', async () => {
    expect((await post({})).status).toBe(400)
  })

  it('404s for a conversation outside the account', async () => {
    h.conversation = null
    expect((await post({ conversation_id: 'x' })).status).toBe(404)
  })

  it('says when no AI is available', async () => {
    h.config = null
    const res = await post({ conversation_id: 'conv-1' })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('ai_not_configured')
  })

  it('refuses an empty conversation', async () => {
    h.messages = []
    const res = await post({ conversation_id: 'conv-1' })
    expect(res.body.code).toBe('no_messages')
  })
})
