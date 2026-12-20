// Banco em memória com a parte da API do supabase-js que os canais usam.
// Só para testes: modela os índices únicos que importam (036, 037, 040, 075)
// para os testes provarem "sem duplicar" e "idempotente".
import type { SupabaseClient } from '@supabase/supabase-js'

type Row = Record<string, unknown>
type Filter = (row: Row) => boolean

export interface FakeDb {
  client: SupabaseClient
  tables: Record<string, Row[]>
  rpcCalls: Array<{ fn: string; args: Row }>
}

/** Colunas únicas por tabela; a linha é ignorada no índice se algum valor for vazio. */
const UNIQUE: Record<string, string[][]> = {
  conversations: [['account_id', 'contact_id']],
  messages: [['conversation_id', 'message_id']],
  contacts: [['account_id', 'instagram_user_id'], ['account_id', 'phone_normalized']],
  instagram_config: [['account_id'], ['ig_user_id']],
  site_channels: [['public_key']],
  webchat_sessions: [['token_hash']],
}

let seq = 0
function nextId(table: string) {
  seq += 1
  return `${table}-${seq}`
}

function violates(tables: Record<string, Row[]>, table: string, row: Row, ignoreId?: unknown) {
  for (const cols of UNIQUE[table] ?? []) {
    if (cols.some((c) => row[c] === null || row[c] === undefined || row[c] === '')) continue
    const hit = (tables[table] ?? []).find(
      (r) => r.id !== ignoreId && cols.every((c) => r[c] === row[c]),
    )
    if (hit) return true
  }
  return false
}

/** Colunas geradas pelo banco (contacts.phone_normalized, 022). */
function derive(table: string, row: Row): Row {
  if (table === 'contacts' && 'phone' in row) {
    row.phone_normalized = String(row.phone ?? '').replace(/\D/g, '')
  }
  return row
}

const uniqueError = { code: '23505', message: 'duplicate key value violates unique constraint' }

export function createFakeDb(seed: Record<string, Row[]> = {}): FakeDb {
  const tables: Record<string, Row[]> = {}
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => derive(k, { ...r }))
  const rpcCalls: FakeDb['rpcCalls'] = []
  let clock = Date.now()

  function builder(table: string) {
    tables[table] ??= []
    const filters: Filter[] = []
    let op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select'
    let payload: Row[] = []
    let patch: Row = {}
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {}
    let order: { col: string; asc: boolean } | null = null
    let limit: number | null = null
    let returning = false
    let error: unknown = null
    let result: Row[] = []

    const run = () => {
      const rows = tables[table]
      if (op === 'insert') {
        result = []
        for (const r of payload) {
          const row = derive(table, { id: nextId(table), created_at: new Date((clock += 1000)).toISOString(), ...r })
          if (violates(tables, table, row)) {
            error = uniqueError
            result = []
            return
          }
          rows.push(row)
          result.push(row)
        }
      } else if (op === 'upsert') {
        result = []
        const cols = upsertOpts.onConflict?.split(',') ?? []
        for (const r of payload) {
          const existing = cols.length
            ? rows.find((x) => cols.every((c) => x[c] === r[c] && r[c] != null))
            : undefined
          if (existing) {
            if (!upsertOpts.ignoreDuplicates) {
              Object.assign(existing, r)
              result.push(existing)
            }
            continue
          }
          const row = derive(table, { id: nextId(table), created_at: new Date((clock += 1000)).toISOString(), ...r })
          if (violates(tables, table, row)) {
            error = uniqueError
            return
          }
          rows.push(row)
          result.push(row)
        }
      } else if (op === 'update') {
        result = rows.filter((r) => filters.every((f) => f(r)))
        for (const r of result) {
          if (violates(tables, table, derive(table, { ...r, ...patch }), r.id)) {
            error = uniqueError
            return
          }
        }
        result.forEach((r) => Object.assign(r, derive(table, { ...r, ...patch })))
      } else if (op === 'delete') {
        result = rows.filter((r) => filters.every((f) => f(r)))
        tables[table] = rows.filter((r) => !result.includes(r))
      } else {
        result = rows.filter((r) => filters.every((f) => f(r)))
      }
      if (order) {
        const { col, asc } = order
        result = [...result].sort((a, b) =>
          String(a[col] ?? '') < String(b[col] ?? '') ? (asc ? -1 : 1) : String(a[col] ?? '') > String(b[col] ?? '') ? (asc ? 1 : -1) : 0,
        )
      }
      if (limit !== null) result = result.slice(0, limit)
    }

    const project = (row: Row) => {
      // Relação usada por send.ts: contact:contacts(...)
      if (table === 'conversations' && row.contact_id) {
        const contact = (tables.contacts ?? []).find((c) => c.id === row.contact_id)
        return { ...row, contact: contact ?? null }
      }
      return { ...row }
    }

    const api: Record<string, unknown> = {
      select() {
        if (op !== 'select') returning = true
        return api
      },
      insert(v: Row | Row[]) {
        op = 'insert'
        payload = Array.isArray(v) ? v : [v]
        return api
      },
      upsert(v: Row | Row[], opts: typeof upsertOpts = {}) {
        op = 'upsert'
        payload = Array.isArray(v) ? v : [v]
        upsertOpts = opts
        return api
      },
      update(v: Row) {
        op = 'update'
        patch = v
        return api
      },
      delete() {
        op = 'delete'
        return api
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val)
        return api
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val)
        return api
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]))
        return api
      },
      gt(col: string, val: string) {
        filters.push((r) => String(r[col]) > val)
        return api
      },
      ilike(col: string, pattern: string) {
        const plain = pattern.replace(/\\([\\%_])/g, '$1').toLowerCase()
        filters.push((r) => typeof r[col] === 'string' && (r[col] as string).toLowerCase() === plain)
        return api
      },
      order(col: string, opts: { ascending?: boolean } = {}) {
        order = { col, asc: opts.ascending !== false }
        return api
      },
      limit(n: number) {
        limit = n
        return api
      },
      maybeSingle() {
        run()
        if (error) return Promise.resolve({ data: null, error })
        if (result.length > 1) return Promise.resolve({ data: null, error: { message: 'multiple rows' } })
        return Promise.resolve({ data: result[0] ? project(result[0]) : null, error: null })
      },
      single() {
        run()
        if (error) return Promise.resolve({ data: null, error })
        if (result.length !== 1) return Promise.resolve({ data: null, error: { message: `expected 1 row, got ${result.length}` } })
        return Promise.resolve({ data: project(result[0]), error: null })
      },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        try {
          run()
          const data = error ? null : op === 'select' || returning ? result.map(project) : null
          return Promise.resolve({ data, error }).then(resolve, reject)
        } catch (e) {
          return Promise.reject(e).then(resolve, reject)
        }
      },
    }
    return api
  }

  const client = {
    from: (table: string) => builder(table),
    rpc: (fn: string, args: Row) => {
      rpcCalls.push({ fn, args })
      if (fn === 'ingest_chat_message') {
        const identity = args.p_identity as Row
        const message = args.p_message as Row
        const account_id = args.p_account
        const user_id = args.p_owner
        const session = tables.webchat_sessions?.find((w) => w.id === identity.session_id && w.account_id === account_id)
        const contacts = tables.contacts ??= []
        let person = contacts.find((c) => c.account_id === account_id &&
          (c.id === (session?.contact_id ?? identity.id) ||
            (identity.instagram_user_id && c.instagram_user_id === identity.instagram_user_id)))
        if (!person) {
          person = { ...identity, id: nextId('contacts'), account_id, user_id,
            name: session?.visitor_name ?? identity.name, email: session?.visitor_email, phone: '' }
          contacts.push(person)
        }
        const conversations = tables.conversations ??= []
        const contact_id = person.id
        let conversation = conversations.find((c) => c.account_id === account_id && c.contact_id === contact_id)
        const conversation_created = !conversation
        if (!conversation) {
          conversation = { id: nextId('conversations'), account_id, user_id, contact_id, channel: message.inbound_channel }
          conversations.push(conversation)
        }
        const conversation_id = conversation.id
        if (session) Object.assign(session, { contact_id, conversation_id })
        const messages = tables.messages ??= []
        const duplicate = messages.some((m) => m.conversation_id === conversation_id && m.message_id === message.message_id)
        const id = duplicate ? null : nextId('messages')
        if (id) messages.push({ ...message, id, conversation_id, sender_type: 'customer', status: 'delivered' })
        return Promise.resolve({ data: { conversation, conversation_created, message_id: id }, error: null })
      }
      if (fn === 'bump_conversation_on_inbound') {
        const conv = (tables.conversations ?? []).find((c) => c.id === args.p_conversation_id)
        if (conv) {
          conv.unread_count = Number(conv.unread_count ?? 0) + 1
          conv.last_message_text = args.p_last_message_text
        }
      }
      return Promise.resolve({ data: null, error: null })
    },
  } as unknown as SupabaseClient

  return { client, tables, rpcCalls }
}
