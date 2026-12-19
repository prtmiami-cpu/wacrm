import { describe, expect, it, vi } from 'vitest'

vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({}) }))

import { triggerMatches } from './engine'
import type { Automation } from '@/types'

const automation = (stage_id: string) =>
  ({
    trigger_type: 'deal_stage_entered',
    trigger_config: { pipeline_id: 'p', stage_id },
  }) as unknown as Automation

describe('deal_stage_entered trigger', () => {
  it('fires only for the configured stage', () => {
    expect(triggerMatches(automation('s1'), { stage_id: 's1', deal_id: 'd' })).toBe(true)
    expect(triggerMatches(automation('s1'), { stage_id: 's2', deal_id: 'd' })).toBe(false)
    expect(triggerMatches(automation('s1'), {})).toBe(false)
    expect(triggerMatches(automation(''), { stage_id: '' })).toBe(false)
  })
})
