import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, supabase } = await requireRole('admin')
    const { id } = await params
    const body = await request.json().catch(() => null)
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) || typeof body?.enabled !== 'boolean') {
      return new Response(null, { status: 422 })
    }
    const { data, error } = await supabase.rpc('set_incoming_enabled', {
      p_account: accountId,
      p_pipeline: id,
      p_enabled: body.enabled,
    })
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23514' ? 409 : 500
      return new Response(null, { status })
    }
    return data ? Response.json(data) : new Response(null, { status: 404 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
