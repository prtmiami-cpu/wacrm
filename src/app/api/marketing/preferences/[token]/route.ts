import { verify } from '@/lib/marketing/core'
import { supabaseAdmin } from '@/lib/channels/admin-client'
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const action = verify('confirm', token) ? 'confirm' : 'unsubscribe'
  const permission = verify(action, token)
  if (action === 'confirm' && req.headers.get('origin') !== new URL(req.url).origin)
    return new Response(null, { status: 403 })
  const { data, error } = permission
    ? await supabaseAdmin().rpc('mkt_preference', { p: permission, action })
    : { data: false, error: null }
  return new Response(
    error ? 'Tente novamente.' : data ? 'Preferência registrada.' : 'Link inválido ou expirado.',
    {
      status: error ? 503 : data ? 200 : 410,
      headers: { 'Referrer-Policy': 'no-referrer', 'Content-Type': 'text/plain; charset=utf-8' },
    }
  )
}
