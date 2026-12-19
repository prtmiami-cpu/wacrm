import type { SupabaseClient } from '@supabase/supabase-js'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'

// ------------------------------------------------------------
// Lead (contato) dos canais novos: cria ou reaproveita, sem duplicar.
// ------------------------------------------------------------

export interface ContactRow {
  id: string
  name?: string | null
  phone?: string | null
  email?: string | null
  instagram_user_id?: string | null
  instagram_username?: string | null
  [key: string]: unknown
}

export interface ContactOutcome {
  contact: ContactRow
  wasCreated: boolean
}

async function findByInstagramId(
  db: SupabaseClient,
  accountId: string,
  igsid: string,
): Promise<ContactRow | null> {
  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .eq('instagram_user_id', igsid)
    .maybeSingle()
  if (error) {
    console.error('[channels] instagram contact lookup failed:', error.message)
    return null
  }
  return (data as ContactRow | null) ?? null
}

export async function findOrCreateInstagramContact(
  db: SupabaseClient,
  args: {
    accountId: string
    ownerUserId: string
    igsid: string
    name?: string | null
    username?: string | null
  },
): Promise<ContactOutcome | null> {
  const existing = await findByInstagramId(db, args.accountId, args.igsid)
  if (existing) {
    // Preenche o usuário do Instagram quando ele aparece. O nome fica como
    // está: a equipe pode ter corrigido à mão.
    if (args.username && args.username !== existing.instagram_username) {
      await db
        .from('contacts')
        .update({ instagram_username: args.username, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
    }
    return { contact: existing, wasCreated: false }
  }

  const displayName =
    args.name?.trim() || (args.username ? `@${args.username}` : `Instagram ${args.igsid.slice(-6)}`)

  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: args.accountId,
      user_id: args.ownerUserId,
      // phone é NOT NULL no esquema; '' fica fora do índice único da 022.
      phone: '',
      name: displayName,
      instagram_user_id: args.igsid,
      instagram_username: args.username ?? null,
    })
    .select()
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await findByInstagramId(db, args.accountId, args.igsid)
      if (raced) return { contact: raced, wasCreated: false }
    }
    console.error('[channels] instagram contact create failed:', error.message)
    return null
  }
  return { contact: data as ContactRow, wasCreated: true }
}

export function normalizeEmail(email: string | null | undefined): string | null {
  const value = (email ?? '').trim().toLowerCase()
  return value ? value : null
}

async function findByEmail(
  db: SupabaseClient,
  accountId: string,
  email: string,
): Promise<ContactRow | null> {
  // ilike sem curingas = comparação sem diferenciar maiúsculas. Escapa
  // % e _ para o e-mail não virar padrão.
  const pattern = email.replace(/[\\%_]/g, (c) => `\\${c}`)
  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .ilike('email', pattern)
    .order('created_at', { ascending: true })
    .limit(1)
  if (error) {
    console.error('[channels] email contact lookup failed:', error.message)
    return null
  }
  return (data?.[0] as ContactRow | undefined) ?? null
}

/**
 * Lead do formulário ou do chat do site. Procura pelo telefone (mesma
 * regra do WhatsApp, importação e cadastro manual) e depois pelo e-mail.
 * Achou: completa só o que estiver em branco. Não achou: cria.
 */
export async function findOrCreateLeadContact(
  db: SupabaseClient,
  args: {
    accountId: string
    ownerUserId: string
    name?: string | null
    email?: string | null
    phone?: string | null
  },
): Promise<ContactOutcome | null> {
  const email = normalizeEmail(args.email)
  const phone = args.phone && normalizePhone(args.phone) ? args.phone.trim() : null

  let existing: ContactRow | null = null
  if (phone) existing = (await findExistingContact(db, args.accountId, phone)) as ContactRow | null
  if (!existing && email) existing = await findByEmail(db, args.accountId, email)

  if (existing) {
    const patch: Record<string, unknown> = {}
    if (email && !existing.email) patch.email = email
    if (phone && !normalizePhone(existing.phone ?? '')) patch.phone = phone
    if (args.name?.trim() && !existing.name) patch.name = args.name.trim()
    if (Object.keys(patch).length > 0) {
      const { data: updated } = await db
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .maybeSingle()
      if (updated) existing = updated as ContactRow
    }
    return { contact: existing, wasCreated: false }
  }

  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: args.accountId,
      user_id: args.ownerUserId,
      phone: phone ?? '',
      email,
      name: args.name?.trim() || email || phone || 'Visitante do site',
    })
    .select()
    .single()

  if (error) {
    if (isUniqueViolation(error) && phone) {
      const raced = (await findExistingContact(db, args.accountId, phone)) as ContactRow | null
      if (raced) return { contact: raced, wasCreated: false }
    }
    console.error('[channels] lead contact create failed:', error.message)
    return null
  }
  return { contact: data as ContactRow, wasCreated: true }
}
