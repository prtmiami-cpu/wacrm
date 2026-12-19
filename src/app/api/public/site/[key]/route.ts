import { gateSite, json, preflight } from '@/lib/site/http'

// Configuração pública do site, lida pelo widget ao carregar.
export async function OPTIONS(request: Request) {
  return preflight(request)
}

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const gate = await gateSite(request, key, 'chatPoll')
  if (!gate.ok) return gate.response
  const { site, origin } = gate
  return json(origin, {
    name: site.name,
    form_enabled: site.form_enabled,
    chat_enabled: site.chat_enabled,
    welcome_message: site.welcome_message,
  })
}
