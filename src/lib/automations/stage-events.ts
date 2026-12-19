import type { SupabaseClient } from '@supabase/supabase-js'
import type { DispatchInput } from './engine'

/**
 * Drains the deal_stage_events queue (migration 072) and fires
 * `deal_stage_entered` automations. Called by the automations cron.
 *
 * Each row is claimed by flipping processed_at from NULL in a single
 * UPDATE, so two overlapping cron runs never dispatch the same event.
 * An event is dispatched at most once: a failure inside an automation
 * is logged by the engine, not retried here (same as every other
 * trigger).
 */
export interface StageEventRow {
  id: string
  account_id: string
  deal_id: string
  contact_id: string | null
  conversation_id: string | null
  stage_id: string
}

export const STAGE_EVENT_BATCH = 100
const RETENTION_DAYS = 7

export async function drainDealStageEvents(
  db: SupabaseClient,
  dispatch: (input: DispatchInput) => Promise<void>,
  now: Date = new Date(),
): Promise<number> {
  const { data: pending, error } = await db
    .from('deal_stage_events')
    .select('id')
    .is('processed_at', null)
    .order('created_at', { ascending: true })
    .limit(STAGE_EVENT_BATCH)
  if (error) {
    console.error('[automations] deal_stage_events read failed:', error.message)
    return 0
  }
  const ids = (pending ?? []).map((r) => r.id as string)

  let dispatched = 0
  if (ids.length > 0) {
    const { data: claimed, error: claimErr } = await db
      .from('deal_stage_events')
      .update({ processed_at: now.toISOString() })
      .in('id', ids)
      .is('processed_at', null)
      .select('id, account_id, deal_id, contact_id, conversation_id, stage_id')
    if (claimErr) {
      console.error('[automations] deal_stage_events claim failed:', claimErr.message)
      return 0
    }
    for (const row of (claimed ?? []) as StageEventRow[]) {
      await dispatch({
        accountId: row.account_id,
        triggerType: 'deal_stage_entered',
        contactId: row.contact_id,
        context: {
          stage_id: row.stage_id,
          deal_id: row.deal_id,
          ...(row.conversation_id ? { conversation_id: row.conversation_id } : {}),
        },
      })
      dispatched++
    }
  }

  // Keep the queue small: processed events only matter for a while.
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000)
  await db
    .from('deal_stage_events')
    .delete()
    .not('processed_at', 'is', null)
    .lt('processed_at', cutoff.toISOString())

  return dispatched
}
