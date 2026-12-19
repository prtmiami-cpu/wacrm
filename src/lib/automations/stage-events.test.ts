import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { drainDealStageEvents } from './stage-events'

/** Minimal chainable stand-in for the supabase query builder. */
function fakeDb(opts: { pending: { id: string }[]; claimed: unknown[] }) {
  const calls: string[] = []
  const chain = (result: unknown) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'is', 'order', 'limit', 'update', 'in', 'delete', 'not', 'lt']) {
      q[m] = (...args: unknown[]) => {
        calls.push(`${m}:${JSON.stringify(args[0] ?? null)}`)
        return q
      }
    }
    q.then = (resolve: (v: unknown) => void) => resolve(result)
    return q
  }
  let n = 0
  const db = {
    from: () => {
      n++
      if (n === 1) return chain({ data: opts.pending, error: null })
      if (n === 2) return chain({ data: opts.claimed, error: null })
      return chain({ data: null, error: null })
    },
  } as unknown as SupabaseClient
  return { db, calls }
}

describe('drainDealStageEvents', () => {
  it('dispatches one deal_stage_entered per claimed event', async () => {
    const { db, calls } = fakeDb({
      pending: [{ id: 'e1' }, { id: 'e2' }],
      claimed: [
        { id: 'e1', account_id: 'a', deal_id: 'd1', contact_id: 'c1', conversation_id: 'v1', stage_id: 's1' },
        { id: 'e2', account_id: 'a', deal_id: 'd2', contact_id: null, conversation_id: null, stage_id: 's2' },
      ],
    })
    const dispatch = vi.fn().mockResolvedValue(undefined)
    const n = await drainDealStageEvents(db, dispatch, new Date('2026-12-19T12:00:00Z'))
    expect(n).toBe(2)
    expect(dispatch).toHaveBeenNthCalledWith(1, {
      accountId: 'a',
      triggerType: 'deal_stage_entered',
      contactId: 'c1',
      context: { stage_id: 's1', deal_id: 'd1', conversation_id: 'v1' },
    })
    expect(dispatch).toHaveBeenNthCalledWith(2, {
      accountId: 'a',
      triggerType: 'deal_stage_entered',
      contactId: null,
      context: { stage_id: 's2', deal_id: 'd2' },
    })
    // The claim only takes rows still unprocessed.
    expect(calls).toContain('update:{"processed_at":"2026-12-19T12:00:00.000Z"}')
    expect(calls.filter((c) => c === 'is:"processed_at"')).toHaveLength(2)
  })

  it('dispatches nothing when another run already claimed the rows', async () => {
    const { db } = fakeDb({ pending: [{ id: 'e1' }], claimed: [] })
    const dispatch = vi.fn()
    expect(await drainDealStageEvents(db, dispatch)).toBe(0)
    expect(dispatch).not.toHaveBeenCalled()
  })
})
