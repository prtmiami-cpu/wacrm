import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, supabase } = await requireRole('agent')
    const { id } = await params
    const body = await request.json().catch(() => null)
    if (
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
      !['accept', 'reject'].includes(body?.action)
    ) {
      return new Response(null, { status: 422 })
    }
    const { data, error } = await supabase.rpc('decide_incoming', {
      p_account: accountId,
      p_deal: id,
      p_action: body.action,
    })
    if (error) return new Response(null, { status: error.code === '42501' ? 403 : 500 })
    if (data.status === 200) return Response.json(data.deal)
    return new Response(null, { status: data.status })
  } catch (error) {
    return toErrorResponse(error)
  }
}
