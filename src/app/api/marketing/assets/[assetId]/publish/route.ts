import { uuid } from '@/lib/marketing/core'
import { writeDashboard, badRequest } from '@/lib/marketing/dashboard'
export async function POST(request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  return writeDashboard(request, 'admin', async ({ db, accountId, actor }) => {
    const { assetId } = await params
    if (!uuid(assetId)) return badRequest(404)
    const { data, error } = await db.rpc('mkt_publish', { a: accountId, asset: assetId, actor })
    if (error) return badRequest(error.code === 'P0002' ? 404 : 409)
    const url = new URL('/f/' + data, request.url).href
    return Response.json({
      url,
      embed: '<iframe title="Formulário" width="100%" height="760" src="' + url + '"></iframe>',
    })
  })
}
