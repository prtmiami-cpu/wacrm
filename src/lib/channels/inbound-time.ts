/**
 * RF-KOM-002d-D19: classification only. The caller must supply the server
 * reception instant and a channel-specific timestamp unit. This module never
 * decides whether a commercial cycle may open.
 */
const MAX_FUTURE_MS = 5 * 60 * 1000
const MAX_DATE_MS = 8_640_000_000_000_000

export type InboundTime =
  | { status: 'valid'; source: 'provider'; occurredAt: string }
  | { status: 'absent'; source: 'server'; occurredAt: string }
  | {
      status: 'invalid'
      source: 'provider' | 'server'
      occurredAt: null
      reason: 'invalid-reception' | 'invalid-activation' | 'invalid-timestamp' | 'future' | 'before-activation'
    }

export interface InboundTimeInput {
  /** Only undefined denotes an absent field; a present null is invalid. */
  timestamp?: unknown
  unit: 'seconds' | 'milliseconds'
  /** Captured at reception, not at a later worker execution. */
  serverReceivedAtMs: number
  /** Supply only from a reliable, account/channel-specific activation record. */
  verifiedActivationAtMs?: number
}

function isEpochMs(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_MS
}

function parseEpoch(raw: unknown, unit: InboundTimeInput['unit']): number | null {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+$/.test(raw))) {
    return null
  }
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) return null
  const ms = unit === 'seconds' ? value * 1000 : value
  return isEpochMs(ms) ? ms : null
}

export function classifyInboundTime(input: InboundTimeInput): InboundTime {
  const source = input.timestamp === undefined ? 'server' : 'provider'
  const invalid = (reason: Extract<InboundTime, { status: 'invalid' }>['reason']): InboundTime =>
    ({ status: 'invalid', source, occurredAt: null, reason })

  if (!isEpochMs(input.serverReceivedAtMs)) return invalid('invalid-reception')
  const activation = input.verifiedActivationAtMs
  if (activation !== undefined && (!isEpochMs(activation) || activation > input.serverReceivedAtMs)) {
    return invalid('invalid-activation')
  }

  const ms = input.timestamp === undefined
    ? input.serverReceivedAtMs
    : parseEpoch(input.timestamp, input.unit)
  if (ms === null) return invalid('invalid-timestamp')
  if (ms > input.serverReceivedAtMs + MAX_FUTURE_MS) return invalid('future')
  if (activation !== undefined && ms < activation) return invalid('before-activation')

  // The range check precedes ISO conversion so untrusted input cannot cause RangeError.
  const occurredAt = new Date(ms).toISOString()
  return source === 'server'
    ? { status: 'absent', source, occurredAt }
    : { status: 'valid', source, occurredAt }
}

/**
 * Metadata for ingest_chat_message. created_at remains an operational
 * message date (the inbox needs a non-null value); for invalid provider
 * timestamps it records reception, NOT a trusted occurrence or eligibility
 * for the next commercial cycle. The three inbound_* fields retain that
 * distinction in the database.
 */
export function inboundTimeFields(time: InboundTime, serverReceivedAtMs: number) {
  if (!isEpochMs(serverReceivedAtMs)) throw new Error('Invalid server reception instant')
  return {
    created_at: time.occurredAt ?? new Date(serverReceivedAtMs).toISOString(),
    inbound_time_status: time.status,
    inbound_time_source: time.source,
    inbound_occurred_at: time.occurredAt,
  }
}
