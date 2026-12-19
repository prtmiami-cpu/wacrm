import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  InstagramApiError,
  fetchInstagramAccount,
  subscribeInstagramWebhooks,
} from '@/lib/instagram/api'

// Configuração do Instagram Direct da empresa (RF11). Ler: qualquer membro.
// Gravar e remover: admin+. O token é conferido na API do Instagram,
// criptografado e gravado pelo servidor; ele nunca volta para o navegador.

export async function GET() {
  try {
    const { accountId } = await requireRole('viewer')
    const { data, error } = await supabaseAdmin()
      .from('instagram_config')
      .select('ig_user_id, username, is_active, updated_at')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({ connected: !!data, config: data ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const accessToken = typeof body?.access_token === 'string' ? body.access_token.trim() : ''
    if (!accessToken) {
      return NextResponse.json({ error: 'Informe o token de acesso do Instagram.' }, { status: 400 })
    }

    let account: { igUserId: string; username: string | null }
    try {
      account = await fetchInstagramAccount(accessToken)
    } catch (err) {
      const msg = err instanceof InstagramApiError ? err.message : 'Falha ao validar o token'
      return NextResponse.json({ error: `Token recusado pelo Instagram: ${msg}` }, { status: 400 })
    }

    // A mesma conta do Instagram não pode atender duas empresas: o webhook
    // não saberia para qual mandar a mensagem.
    const db = supabaseAdmin()
    const { data: taken } = await db
      .from('instagram_config')
      .select('account_id')
      .eq('ig_user_id', account.igUserId)
      .maybeSingle()
    if (taken && taken.account_id !== accountId) {
      return NextResponse.json(
        { error: 'Esta conta do Instagram já está ligada a outra empresa.' },
        { status: 409 },
      )
    }

    const { error } = await db.from('instagram_config').upsert(
      {
        account_id: accountId,
        created_by: userId,
        ig_user_id: account.igUserId,
        username: account.username,
        access_token: encrypt(accessToken),
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' },
    )
    if (error) throw error

    const subscribed = await subscribeInstagramWebhooks(accessToken)
    return NextResponse.json({
      connected: true,
      config: { ig_user_id: account.igUserId, username: account.username, is_active: true },
      webhook_subscribed: subscribed,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const { error } = await supabaseAdmin()
      .from('instagram_config')
      .delete()
      .eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ connected: false })
  } catch (err) {
    return toErrorResponse(err)
  }
}
