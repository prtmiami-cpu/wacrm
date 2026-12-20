import { uuid } from '@/lib/marketing/core'
import { readDashboard, badRequest } from '@/lib/marketing/dashboard'
export async function GET(
  request: Request,
  { params }: { params: Promise<{ contactId: string }> }
) {
  return readDashboard(async ({ db, accountId }) => {
    const { contactId } = await params
    if (!uuid(contactId)) return badRequest(404)
    const { data, error } = await db
      .from('mkt_events')
      .select('kind,occurred_at,attributes')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('occurred_at', { ascending: false })
      .limit(50)
    return error ? badRequest(503) : Response.json(data)
  })
}
