import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { generateSiteKey } from '@/lib/site/public'
import { parseSiteChannelInput } from '@/lib/site/settings'

const COLUMNS =
  'id, name, public_key, allowed_origins, form_enabled, chat_enabled, welcome_message, created_at, updated_at'

// PATCH: muda o site. { rotate_key: true } gera chave nova (a antiga para
// de funcionar na hora; o código do site precisa ser trocado).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const parsed = parseSiteChannelInput(body, { requireName: false })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const patch: Record<string, unknown> = { ...parsed.value, updated_at: new Date().toISOString() }
    if (body?.rotate_key === true) patch.public_key = generateSiteKey()

    const { data, error } = await supabase
      .from('site_channels')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Site não encontrado' }, { status: 404 })
    return NextResponse.json({ site: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase
      .from('site_channels')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
