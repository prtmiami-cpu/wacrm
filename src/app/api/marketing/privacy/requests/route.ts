import { uuid, mac } from '@/lib/marketing/core'
import { writeDashboard, badRequest, trimmed } from '@/lib/marketing/dashboard'
export async function POST(request: Request) {
  return writeDashboard(request, 'owner', async ({ db, accountId, body, actor }) => {
    if (!uuid(body.contact) || !trimmed(body.protocol) || body.verified !== true)
      return badRequest()
    if (body.action === 'export') {
      const tables = [
        'contacts',
        'form_submissions',
        'mkt_permissions',
        'mkt_events',
        'mkt_deliveries',
      ]
      const rows = await Promise.all(
        tables.map(async (name) => {
          const { data, error } = await db
            .from(name)
            .select('*')
            .eq('account_id', accountId)
            .eq(name === 'contacts' ? 'id' : 'contact_id', body.contact)
          if (error) throw new Error('Falha na exportação')
          return [
            name,
            data.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(([key]) => !/(hash|hmac|digest|token)/.test(key))
              )
            ),
          ]
        })
      )
      return Response.json(Object.fromEntries(rows))
    }
    if (body.action !== 'erase' || body.retentionCleared !== true) return badRequest()
    const receipt = mac(accountId, 'erase', trimmed(body.protocol))
    const { data, error } = await db.rpc('mkt_forget', {
      a: accountId,
      target: body.contact,
      actor,
      receipt,
    })
    return error ? badRequest(409) : data ? Response.json({ receipt }) : badRequest(404)
  })
}
