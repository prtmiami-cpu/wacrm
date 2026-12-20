import { readDashboard } from '@/lib/marketing/dashboard'
export async function GET() {
  return readDashboard(async ({ db, accountId }) => {
    const counts = await Promise.all(
      ['accepted', 'queued', 'failed', 'unknown', 'blocked'].map(async (status) => {
        const { count, error } = await db
          .from('mkt_deliveries')
          .select('id', { head: true, count: 'exact' })
          .eq('account_id', accountId)
          .eq('status', status)
        if (error) throw new Error('Reporting unavailable')
        return [status, count]
      })
    )
    return Response.json(Object.fromEntries(counts))
  })
}
