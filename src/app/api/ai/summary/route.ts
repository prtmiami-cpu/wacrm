import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadCopilotAiConfig } from '@/lib/ai/platform'
import { buildConversationContext } from '@/lib/ai/context'
import { generateReply } from '@/lib/ai/generate'
import { buildSummaryPrompt, cleanSummary } from '@/lib/ai/summary'
import { logAiUsage } from '@/lib/ai/usage'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/summary  (agent+)
 *
 * Body: { conversation_id }
 * Returns: { summary, summarized_at }
 *
 * Summarizes the recent conversation with the account's AI key (or
 * the platform key) and stores it on the conversation so the whole
 * team sees it (migration 073).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const userLimit = checkRateLimit(`ai-summary:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = checkRateLimit(`ai-summary-acct:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const body = await request.json().catch(() => null)
    const conversationId =
      body && typeof body.conversation_id === 'string' ? body.conversation_id : ''
    if (!conversationId) {
      return NextResponse.json({ error: t('ai.conversationIdRequired') }, { status: 400 })
    }

    // RLS scopes the SSR client to the caller's account.
    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr) {
      console.error('[ai/summary] conversation lookup error:', convErr)
      return NextResponse.json({ error: t('common.failedToLoadConversation') }, { status: 500 })
    }
    if (!conversation) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 })
    }

    const config = await loadCopilotAiConfig(supabase, accountId).catch((err) => {
      console.error('[ai/summary] loadCopilotAiConfig error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), { code: 'key_decrypt_failed', status: 400 })
    })
    if (!config) {
      return NextResponse.json(
        { error: t('ai.notConfigured'), code: 'ai_not_configured' },
        { status: 400 },
      )
    }

    const messages = await buildConversationContext(supabase, conversationId)
    if (messages.length === 0) {
      return NextResponse.json({ error: t('ai.noMessages'), code: 'no_messages' }, { status: 400 })
    }

    const { text, usage } = await generateReply({
      config,
      systemPrompt: buildSummaryPrompt(),
      messages,
    })
    const summary = cleanSummary(text)
    const summarizedAt = new Date().toISOString()

    const { error: saveErr } = await supabase
      .from('conversations')
      .update({ ai_summary: summary, ai_summary_at: summarizedAt })
      .eq('id', conversationId)
    if (saveErr) {
      // Still hand the summary back; only the shared copy failed.
      console.error('[ai/summary] save failed:', saveErr)
    }

    try {
      void logAiUsage(supabaseAdmin(), {
        accountId,
        conversationId,
        mode: 'summary',
        provider: config.provider,
        model: config.model,
        usage,
      })
    } catch (logErr) {
      console.error('[ai/summary] usage log skipped:', logErr)
    }

    return NextResponse.json({ summary, summarized_at: summarizedAt })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
