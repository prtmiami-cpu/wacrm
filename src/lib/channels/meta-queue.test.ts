import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { drainMetaQueue, prepareMetaEvents, enqueueMetaEvents, type ClaimedMetaEvent } from './meta-queue'

const now = Date.now()
function database(bindings: Record<string, string> = { business: 'account-a', phone: 'account-a', other: 'account-b' }) {
  const rpc = vi.fn()
  const from = vi.fn((table: string) => {
    let rows: Record<string, string>[] = []
    if (table === 'instagram_config') rows = Object.entries(bindings).map(([ig_user_id, account_id]) => ({ ig_user_id, account_id }))
    if (table === 'whatsapp_config') rows = Object.entries(bindings).map(([phone_number_id, account_id]) => ({ phone_number_id, account_id }))
    const q = {
      select: () => q,
      eq: (key: string, value: string) => { rows = rows.filter(r => r[key] === value); return q },
      in: (key: string, values: string[]) => { rows = rows.filter(r => values.includes(r[key])); return q },
      then: (resolve: (result: { data: typeof rows; error: null }) => unknown) => resolve({ data: rows, error: null }),
    }
    return q
  })
  return { db: { from, rpc } as unknown as SupabaseClient, rpc }
}
const ig = (sender: string, mid: string, recipient = 'business') => ({
  sender: { id: sender }, recipient: { id: recipient }, message: { mid, text: 'simulação' }, timestamp: now,
})
const igBody = (...messaging: ReturnType<typeof ig>[]) => ({ object: 'instagram', entry: [{ id: 'business', messaging }] })
const waBody = (...messages: { from: string; id: string }[]) => ({
  object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: 'phone' }, messages,
  } }] }],
})
describe('RF-KOM-002d durable delivery adapter', () => {
  it('splits and preserves order by flow, stable keys and original receipt', async () => {
    const { db } = database()
    const body = igBody(ig('sender1','m1'), ig('sender2','m2'), ig('sender1','m3'))
    body.entry.push({id:'other', messaging:[ig('sender1','m4','other')]})
    const events = await prepareMetaEvents(db, 'instagram', body, now)
    expect(events).toHaveLength(4)
    expect(events[0].flow).toBe(events[2].flow)
    expect(events[0].flow).not.toBe(events[1].flow)
    expect(events[0].account).toBe('account-a')
    expect(events[3].account).toBe('account-b')
    expect(events[0].received_at).toBe(new Date(now).toISOString())
    const retry = await prepareMetaEvents(db, 'instagram', body, now + 1000)
    expect(retry.map(e => e.event_key)).toEqual(events.map(e => e.event_key))
  })
  it('RF-KOM-002d-D12/D18: never acknowledges contradictory Instagram recipient/business bindings', async () => {
    const {db} = database()
    await expect(prepareMetaEvents(db, 'instagram', igBody(ig('sender','m','other')), now)).rejects.toThrow('internal_conflict')
  })
  it('RF-KOM-002d-D12/D18: retains a malformed Instagram message without misclassifying it as a read event', async () => {
    const {db} = database()
    const event = ig('sender','invalid')
    const body = {...igBody(event), entry:[{id:'business', messaging:[{...event,message:null},{sender:{id:'sender'},read:{mid:'x'}},ig('sender','next')]}]}
    const events = await prepareMetaEvents(db,'instagram',body,now)
    expect(events).toHaveLength(2)
    expect(events[0].payload.invalid).toBe(true)
    expect(events[0].payload.body).toMatchObject({entry:[{messaging:[{message:null}]}]})
    expect(events[0].flow).toBe(events[1].flow)
  })
  it('splits WhatsApp messages without mixing sender flows', async () => {
    const { db } = database()
    const body = waBody({from:'5511999990001',id:'1'}, {from:'5511999990002',id:'2'}, {from:'5511999990001',id:'3'})
    const events = await prepareMetaEvents(db, 'whatsapp', body, now)
    expect(events).toHaveLength(3)
    expect(events[0].flow).toBe(events[2].flow)
    expect(events[0].flow).not.toBe(events[1].flow)
    expect(new Set(events.map(e=>e.event_key)).size).toBe(3)
  })
  it('does not pair identities by array position in a multi-sender WhatsApp batch', async () => {
    const { db } = database()
    const body = waBody({from:'5511999990001',id:'1'}, {from:'5511999990002',id:'2'})
    const value = body.entry[0].changes[0].value
    Object.assign(value, {contacts:[
      {wa_id:'5511999990002',user_id:'US.12345678902'},
      {wa_id:'5511999990001',user_id:'US.12345678901'},
    ]})
    const events = await prepareMetaEvents(db, 'whatsapp', body, now)
    expect(events[0].payload.body).toMatchObject({entry:[{changes:[{value:{contacts:[{wa_id:'5511999990001'}]}}]}]})
    expect(events[1].payload.body).toMatchObject({entry:[{changes:[{value:{contacts:[{wa_id:'5511999990002'}]}}]}]})
    expect(events[0].flow).not.toBe(events[1].flow)
  })
  it('refuses missing binding and acknowledges only complete RPC result', async () => {
    const { db, rpc } = database()
    await expect(prepareMetaEvents(db, 'instagram', igBody(ig('sender','m','unknown')), now)).rejects.toThrow()
    const events = await prepareMetaEvents(db, 'instagram', igBody(ig('sender','m')), now)
    rpc.mockResolvedValueOnce({data:[],error:null}).mockResolvedValueOnce({data:null,error:{message:'offline'}}).mockResolvedValueOnce({data:['id'],error:null})
    await expect(enqueueMetaEvents(db,events)).rejects.toThrow()
    await expect(enqueueMetaEvents(db,events)).rejects.toThrow()
    await expect(enqueueMetaEvents(db,events)).resolves.toBe(1)
    expect(rpc).toHaveBeenLastCalledWith('enqueue_meta_batch',{p_events:events})
  })
  for (const scenario of ['success','conflict','expired','invalid','wrong-account'] as const) {
    it('processes and confirms only authorized live work: '+scenario, async () => {
      const { db, rpc } = database()
      const eventInput = (await prepareMetaEvents(db, 'instagram', igBody(ig('sender','m')), now))[0]
      const process = vi.fn(async () => { if (scenario === 'conflict') throw {status:409} })
      rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
        if (name === 'finish_meta') return {data:true,error:null}
        if (name === 'claim_meta') {
          const event: ClaimedMetaEvent = {
            id:'event', channel:'instagram', account_id:scenario==='wrong-account'?'account-b':'account-a',
            payload:{...eventInput.payload,...(scenario==='invalid'?{invalid:true as const}:{})},
            received_at:eventInput.received_at, worker_id:String(args.p_worker), reservation_id:'reservation',
            reserved_until:new Date(Date.now()+(scenario==='expired'?-1000:120000)).toISOString(),
          }
          return {data:[event],error:null}
        }
        throw new Error(name)
      })
      const result = await drainMetaQueue(db,process,1)
      if (scenario === 'expired') {
        expect(result.stale).toBe(1)
        expect(process).not.toHaveBeenCalled()
        expect(rpc).toHaveBeenCalledTimes(1)
      } else {
        const worker = rpc.mock.calls[0][1].p_worker
        expect(rpc).toHaveBeenLastCalledWith('finish_meta',{
          p_event:'event',p_worker:worker,p_reservation:'reservation',p_success:scenario==='success',
          p_error_code:scenario==='success'?null:scenario==='invalid'?'invalid_event':'internal_conflict',
        })
        expect(result.completed).toBe(scenario==='success'?1:0)
        expect(result.failed).toBe(scenario==='success'?0:1)
        expect(process).toHaveBeenCalledTimes(scenario==='success'||scenario==='conflict'?1:0)
      }
    })
  }
})
