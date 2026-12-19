import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/channels/admin-client'

export const badRequest = (status = 422) =>
  Response.json({ error: 'Confira as permissões, o domínio e os campos obrigatórios.' }, { status })
export const trimmed = (value: unknown, maximum = 120) =>
  typeof value === 'string' ? value.trim().slice(0, maximum) : ''

type DashboardContext = {
  db: ReturnType<typeof supabaseAdmin>
  accountId: string
  actor: string
}
type WriteContext = DashboardContext & { body: Record<string, unknown> }

export async function readDashboard(handler: (context: DashboardContext) => Promise<Response>) {
  try {
    const { accountId, userId } = await requireRole('viewer')
    return await handler({ db: supabaseAdmin(), accountId, actor: userId })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function writeDashboard(
  request: Request,
  role: 'admin' | 'owner',
  handler: (context: WriteContext) => Promise<Response>
) {
  if (
    request.headers.get('origin') !== new URL(request.url).origin ||
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return badRequest(403)
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest()
  try {
    const { accountId, userId } = await requireRole(role)
    const db = supabaseAdmin()
    // Owner privacy requests must remain available during a billing suspension.
    if (role === 'admin' && !(await db.rpc('mkt_writable', { a: accountId })).data)
      return badRequest(403)
    return await handler({ db, accountId, actor: userId, body })
  } catch (error) {
    return toErrorResponse(error)
  }
}
