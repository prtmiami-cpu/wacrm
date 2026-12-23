import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveInboundIdentity } from '@/lib/whatsapp/wa-identity'
import { isTemplateWebhookField } from '@/lib/whatsapp/template-webhook'

export type MetaChannel = 'whatsapp' | 'instagram'
type JsonObject = Record<string, unknown>
export interface MetaEnvelope {
  body: JsonObject
  invalid?: true
  // The provider binding is revalidated before processing a claimed item.
  binding: { field: 'phone_number_id' | 'waba_id' | 'ig_user_id'; value: string }
}
export interface MetaEventInput {
  account: string
  channel: MetaChannel
  flow: string
  event_key: string
  payload: MetaEnvelope
  received_at: string
}
export interface ClaimedMetaEvent {
  id: string
  account_id: string
  channel: MetaChannel
  payload: MetaEnvelope
  received_at: string
  worker_id: string
  reservation_id: string
  reserved_until: string
}
export type MetaErrorCode = 'processing_error' | 'internal_conflict' | 'invalid_event' | 'account_read_only'
export class MetaProcessingError extends Error {
  constructor(public readonly reason: MetaErrorCode) { super(reason) }
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null
}
function array(value: unknown): JsonObject[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.some(v => !object(v))) throw new MetaProcessingError('invalid_event')
  return value as JsonObject[]
}
function nonempty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const obj = value as JsonObject
  return '{' + Object.keys(obj).sort().map(key => JSON.stringify(key) + ':' + canonical(obj[key])).join(',') + '}'
}
function digest(...values: unknown[]): string {
  return createHash('sha256').update(canonical(values)).digest('hex')
}

export async function resolveMetaAccount(db: SupabaseClient, binding: MetaEnvelope['binding']): Promise<string> {
  const table = binding.field === 'ig_user_id' ? 'instagram_config' : 'whatsapp_config'
  const { data, error } = await db.from(table).select('account_id').eq(binding.field, binding.value)
  if (error || !Array.isArray(data)) throw new MetaProcessingError('processing_error')
  const accounts = [...new Set(data.map(r => nonempty(r.account_id)).filter(Boolean))]
  // Multiple phone configurations for one WABA are allowed only for a single account.
  if (accounts.length !== 1 || (binding.field !== 'waba_id' && data.length !== 1)) {
    throw new MetaProcessingError('processing_error')
  }
  return accounts[0]!
}

async function waFlow(
  db: SupabaseClient, account: string, number: string, identity: ReturnType<typeof resolveInboundIdentity>,
  queued: MetaEventInput[], fallback: string,
): Promise<string> {
  const aliases = new Set<string>()
  const add = (phone: string | null, bsuid: string | null) => {
    if (phone) aliases.add(digest('wa', number, 'phone', phone))
    if (bsuid) aliases.add(digest('wa', number, 'bsuid', bsuid))
  }
  add(identity.phone, identity.waUserId)
  const found = new Map<string, { phone_normalized?: string; wa_user_id?: string }>()
  for (const [key, value] of [['wa_user_id', identity.waUserId], ['phone_normalized', identity.phone]] as const) {
    if (!value) continue
    const { data, error } = await db.from('contacts').select('id,phone_normalized,wa_user_id').eq('account_id', account).eq(key, value)
    if (error || !Array.isArray(data)) throw new MetaProcessingError('processing_error')
    for (const row of data) if (typeof row.id === 'string') found.set(row.id, row)
  }
  if (found.size > 1) throw new MetaProcessingError('internal_conflict')
  for (const row of found.values()) add(row.phone_normalized ?? null, row.wa_user_id ?? null)
  const keys = [...aliases]
  if (!keys.length) return digest('wa', number, 'unresolved', fallback)
  const { data, error } = await db.from('meta_inbound_flows').select('flow_key')
    .eq('account_id', account).eq('channel', 'whatsapp').in('flow_key', keys)
  if (error || !Array.isArray(data)) throw new MetaProcessingError('processing_error')
  const prior = new Set(data.map(row => row.flow_key as string))
  for (const row of queued) if (row.account === account && aliases.has(row.flow)) prior.add(row.flow)
  // An established flow keeps its identity even after a contact gains a new alias.
  // Two established aliases may represent unmerged histories: refuse ambiguity.
  if (prior.size > 1) throw new MetaProcessingError('internal_conflict')
  return prior.values().next().value ?? keys[0]
}

/** Split a signed delivery into units before ack. The batch is inserted atomically. */
export async function prepareMetaEvents(
  db: SupabaseClient, channel: MetaChannel, body: unknown, receivedAtMs: number,
): Promise<MetaEventInput[]> {
  const root = object(body)
  if (!root) throw new MetaProcessingError('invalid_event')
  const events: MetaEventInput[] = []
  const received_at = new Date(receivedAtMs).toISOString()
  const accounts = new Map<string, string>()
  const accountFor = async (binding: MetaEnvelope['binding']) => {
    const key = canonical(binding)
    const cached = accounts.get(key)
    if (cached) return cached
    const account = await resolveMetaAccount(db, binding)
    accounts.set(key, account)
    return account
  }
  const append = (account: string, binding: MetaEnvelope['binding'], flowParts: unknown[], keyParts: unknown[], unit: JsonObject, invalid = false, flowOverride?: string) => {
    events.push({
      account, channel, flow: flowOverride ?? digest(...flowParts), event_key: digest(...keyParts),
      payload: { body: unit, binding, ...(invalid ? { invalid: true } : {}) }, received_at,
    })
  }

  for (const entry of array(root.entry)) {
    if (channel === 'instagram') {
      if (root.object !== 'instagram') continue
      for (const event of array(entry.messaging)) {
        const message = object(event.message)
        // A missing message property identifies read/reaction events. A present
        // but malformed message must be retained for the audited D18 path.
        if (!Object.hasOwn(event, 'message') || message?.is_echo === true || message?.is_deleted === true) continue
        const sender = nonempty(object(event.sender)?.id)
        const recipient = nonempty(object(event.recipient)?.id)
        const entryBusiness = nonempty(entry.id)
        if (recipient && entryBusiness && recipient !== entryBusiness) throw new MetaProcessingError('internal_conflict')
        const business = recipient ?? entryBusiness
        if (!business) throw new MetaProcessingError('invalid_event')
        if (sender === business) continue // echo/self
        const binding = { field: 'ig_user_id', value: business } as const
        const account = await accountFor(binding)
        const mid = nonempty(message?.mid)
        const unit = { ...root, entry: [{ ...entry, messaging: [event] }] }
        append(account, binding, ['ig', business, sender ?? 'unresolved', sender ? '' : digest(event)],
          ['ig-message', business, mid ?? digest(event)], unit, !sender || !mid)
      }
      continue
    }

    for (const change of array(entry.changes)) {
      const field = nonempty(change.field)
      const value = object(change.value)
      if (!field || !value) throw new MetaProcessingError('invalid_event')
      const withValue = (singleValue: JsonObject) => ({ ...root, entry: [{ ...entry, changes: [{ ...change, value: singleValue }] }] })
      if (isTemplateWebhookField(field)) {
        const waba = nonempty(entry.id)
        if (!waba) throw new MetaProcessingError('invalid_event')
        const binding = { field: 'waba_id', value: waba } as const
        append(await accountFor(binding), binding, ['template', waba], ['template', waba, field, value], withValue(value))
        continue
      }
      const messages = array(value.messages)
      const statuses = array(value.statuses)
      if (!messages.length && !statuses.length) continue
      const phoneId = nonempty(object(value.metadata)?.phone_number_id)
      if (!phoneId) throw new MetaProcessingError('invalid_event')
      const binding = { field: 'phone_number_id', value: phoneId } as const
      const account = await accountFor(binding)
      const contacts = array(value.contacts)
      for (let i = 0; i < messages.length; i++) {
        const message = messages[i]
        const messageIdentity = {
          from: nonempty(message.from) ?? undefined,
          from_user_id: nonempty(message.from_user_id) ?? undefined,
        }
        const direct = resolveInboundIdentity(messageIdentity)
        // Meta batches may contain multiple people. Never infer an alias
        // from array position when an explicit sender identity is present.
        const contactIdentity = (c: JsonObject) => ({
          wa_id: nonempty(c.wa_id) ?? undefined,
          user_id: nonempty(c.user_id) ?? undefined,
        })
        const matches = contacts.filter(c => {
          const known = resolveInboundIdentity({}, contactIdentity(c))
          const shares = (direct.phone && direct.phone === known.phone)
            || (direct.waUserId && direct.waUserId === known.waUserId)
          const conflicts = (direct.phone && known.phone && direct.phone !== known.phone)
            || (direct.waUserId && known.waUserId && direct.waUserId !== known.waUserId)
          return shares && !conflicts
        })
        const contact = matches.length === 1 ? matches[0]
          : !direct.phone && !direct.waUserId && messages.length === 1 && contacts.length === 1 ? contacts[0] : undefined
        const identity = resolveInboundIdentity(messageIdentity, contact ? contactIdentity(contact) : undefined)
        const mid = nonempty(message.id)
        const flow = await waFlow(db, account, phoneId, identity, events, digest(message))
        append(account, binding, [], ['wa-message', phoneId, mid ?? digest(message)],
          withValue({ ...value, statuses: [], messages: [message], contacts: contact ? [contact] : [] }),
          !mid || (!identity.phone && !identity.waUserId) || matches.length > 1, flow)
      }
      for (const status of statuses) {
        const mid = nonempty(status.id)
        append(account, binding, ['wa-status', phoneId, mid ?? digest(status)],
          ['wa-status', phoneId, status], withValue({ ...value, messages: [], contacts: [], statuses: [status] }),
          !mid || !nonempty(status.status))
      }
    }
  }
  return events
}

export async function enqueueMetaEvents(db: SupabaseClient, events: MetaEventInput[]): Promise<number> {
  if (!events.length) return 0 // explicitly recognized non-actionable events
  const { data, error } = await db.rpc('enqueue_meta_batch', { p_events: events })
  if (error || !Array.isArray(data) || data.length !== events.length) throw new MetaProcessingError('processing_error')
  return data.length
}

export async function persistMetaWebhook(db: SupabaseClient, channel: MetaChannel, body: unknown, receivedAtMs: number): Promise<number> {
  return enqueueMetaEvents(db, await prepareMetaEvents(db, channel, body, receivedAtMs))
}

function errorCode(err: unknown): MetaErrorCode {
  if (err instanceof MetaProcessingError) return err.reason
  const value = object(err)
  return value?.code === 'PT409' || value?.status === 409 || value?.message === 'internal_conflict'
    ? 'internal_conflict' : 'processing_error'
}

/** One claim at a time. Lease exceeds the 60-second route execution cap; do not
 * pre-reserve a batch. The DB independently validates worker, token and expiry. */
export async function drainMetaQueue(
  db: SupabaseClient,
  process: (event: ClaimedMetaEvent) => Promise<void>,
  maxEvents = 10,
  deadlineMs = Date.now() + 45_000,
): Promise<{ completed: number; failed: number; stale: number }> {
  const worker = randomUUID()
  const summary = { completed: 0, failed: 0, stale: 0 }
  for (let i = 0; i < maxEvents && Date.now() < deadlineMs; i++) {
    const { data, error } = await db.rpc('claim_meta', { p_worker: worker, p_limit: 1, p_lease_seconds: 120 })
    if (error || !Array.isArray(data)) throw new MetaProcessingError('processing_error')
    const event = data[0] as ClaimedMetaEvent | undefined
    if (!event) break
    let reason: MetaErrorCode | null = null
    try {
      if (event.worker_id !== worker || !event.reservation_id || !Number.isFinite(Date.parse(event.reserved_until))
        || Date.parse(event.reserved_until) <= Date.now()) {
        summary.stale++
        continue
      }
      if (event.payload.invalid) throw new MetaProcessingError('invalid_event')
      if (await resolveMetaAccount(db, event.payload.binding) !== event.account_id) throw new MetaProcessingError('internal_conflict')
      await process(event)
    } catch (err) {
      reason = errorCode(err)
    }
    const { data: finished, error: finishError } = await db.rpc('finish_meta', {
      p_event: event.id, p_worker: worker, p_reservation: event.reservation_id,
      p_success: reason === null, p_error_code: reason,
    })
    if (finishError) throw new MetaProcessingError('processing_error')
    if (finished !== true) summary.stale++
    else if (reason) summary.failed++
    else summary.completed++
  }
  return summary
}
