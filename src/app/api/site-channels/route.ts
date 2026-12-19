import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { generateSiteKey } from '@/lib/site/public'
import { parseSiteChannelInput } from '@/lib/site/settings'

// Sites da empresa (formulário + chat). Ler: qualquer membro. Criar: admin+.
const COLUMNS =
  'id, name, public_key, allowed_origins, form_enabled, chat_enabled, welcome_message, created_at, updated_at'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { data, error } = await supabase
      .from('site_channels')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (error) throw error
    return NextResponse.json({ sites: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const parsed = parseSiteChannelInput(await request.json().catch(() => null), { requireName: true })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const { data, error } = await supabase
      .from('site_channels')
      .insert({
        ...parsed.value,
        account_id: accountId,
        created_by: userId,
        public_key: generateSiteKey(),
      })
      .select(COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ site: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
