import { supabaseAdmin } from '@/lib/channels/admin-client'
import { authorized, receive } from '@/lib/marketing/brevo'
export async function POST(req: Request) {
  if (!authorized(req.headers.get('authorization'))) return new Response(null, { status: 401 })
  const reader = req.body?.getReader()
  if (!reader) return new Response(null, { status: 400 })
  let body
  try {
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 65536) {
        await reader.cancel()
        return new Response(null, { status: 413 })
      }
      chunks.push(value)
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
  } catch {
    return new Response(null, { status: 400 })
  }
  try {
    await receive(supabaseAdmin(), body)
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 503 })
  }
}
