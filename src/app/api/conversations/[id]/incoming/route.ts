import { requireRole, toErrorResponse } from '@/lib/auth/account'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, supabase } = await requireRole('agent')
    const { id } = await params
    const body = await request.json().catch(() => null)
    if (
      body?.action !== 'link' ||
      ![id, body.analysisId, body.dealId, body.sourceContactId, body.destinationContactId].every(
        (v) => typeof v === 'string' && uuid.test(v)
      ) ||
      !Number.isInteger(body.version) ||
      body.version < 0 ||
      body.version > 2147483647 ||
      (body.confirmDistinct !== undefined && typeof body.confirmDistinct !== 'boolean')
    )
      return new Response(null, { status: 422 })

    const { data, error } = await supabase.rpc('link_incoming', {
      p_account: accountId,
      p_chat: id,
      p_analysis: body.analysisId,
      p_deal: body.dealId,
      p_version: body.version,
      p_source: body.sourceContactId,
      p_destination: body.destinationContactId,
      p_confirm: body.confirmDistinct === true,
    })
    if (error) return new Response(null, { status: error.code === '42501' ? 403 : 500 })
    if (data.status === 200) return Response.json(data.deal)
    return Response.json({ reason: data.reason }, { status: data.status })
  } catch (error) {
    return toErrorResponse(error)
  }
}
