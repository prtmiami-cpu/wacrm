// ------------------------------------------------------------
// Cliente mínimo da API do Instagram (login do Instagram), em
// graph.instagram.com. Docs:
// https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
// ------------------------------------------------------------

export const DEFAULT_INSTAGRAM_API_VERSION = 'v24.0'
const VERSION_FORMAT = /^v\d{1,3}\.\d$/

export function instagramApiBase(raw: string | undefined = process.env.INSTAGRAM_API_VERSION): string {
  const v = raw?.trim()
  return `https://graph.instagram.com/${v && VERSION_FORMAT.test(v) ? v : DEFAULT_INSTAGRAM_API_VERSION}`
}

/** Limite de texto do Instagram: 1000 bytes em UTF-8. */
export const INSTAGRAM_TEXT_MAX_BYTES = 1000

export class InstagramApiError extends Error {
  readonly status: number
  readonly code: number | null
  constructor(message: string, status: number, code: number | null = null) {
    super(message)
    this.name = 'InstagramApiError'
    this.status = status
    this.code = code
  }
}

type FetchLike = typeof fetch

async function call<T>(
  url: string,
  init: RequestInit,
  fetchImpl: FetchLike,
): Promise<T> {
  const res = await fetchImpl(url, init)
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (!res.ok) {
    const err = (body as { error?: { message?: string; code?: number } } | null)?.error
    throw new InstagramApiError(err?.message ?? `Instagram API HTTP ${res.status}`, res.status, err?.code ?? null)
  }
  return body as T
}

export interface InstagramSendInput {
  igUserId: string
  accessToken: string
  recipientId: string
  text?: string | null
  imageUrl?: string | null
}

export function buildInstagramMessage(input: Pick<InstagramSendInput, 'text' | 'imageUrl'>):
  | { text: string }
  | { attachments: Array<{ type: 'image'; payload: { url: string } }> } {
  if (input.imageUrl) {
    return { attachments: [{ type: 'image', payload: { url: input.imageUrl } }] }
  }
  const text = (input.text ?? '').trim()
  if (!text) throw new InstagramApiError('Mensagem vazia', 400)
  if (Buffer.byteLength(text, 'utf8') > INSTAGRAM_TEXT_MAX_BYTES) {
    throw new InstagramApiError('O Instagram aceita até 1000 bytes por mensagem', 400)
  }
  return { text }
}

export async function sendInstagramMessage(
  input: InstagramSendInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ messageId: string }> {
  const message = buildInstagramMessage(input)
  const data = await call<{ message_id?: string }>(
    `${instagramApiBase()}/${encodeURIComponent(input.igUserId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ recipient: { id: input.recipientId }, message }),
    },
    fetchImpl,
  )
  if (!data?.message_id) throw new InstagramApiError('Resposta do Instagram sem message_id', 502)
  return { messageId: data.message_id }
}

/** Confere o token e descobre a conta profissional dona dele. */
export async function fetchInstagramAccount(
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ igUserId: string; username: string | null }> {
  const data = await call<{ user_id?: string; id?: string; username?: string }>(
    `${instagramApiBase()}/me?fields=user_id,username`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    fetchImpl,
  )
  const igUserId = data?.user_id ?? data?.id
  if (!igUserId) throw new InstagramApiError('Token sem conta do Instagram', 400)
  return { igUserId: String(igUserId), username: data.username ?? null }
}

/** Nome e usuário de quem escreveu. Melhor esforço: erro vira null. */
export async function fetchInstagramProfile(
  igsid: string,
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ name: string | null; username: string | null } | null> {
  try {
    const data = await call<{ name?: string; username?: string }>(
      `${instagramApiBase()}/${encodeURIComponent(igsid)}?fields=name,username`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      fetchImpl,
    )
    return { name: data?.name ?? null, username: data?.username ?? null }
  } catch (err) {
    console.warn('[instagram] profile lookup failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Assina a conta no webhook de mensagens do app. */
export async function subscribeInstagramWebhooks(
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  try {
    const data = await call<{ success?: boolean }>(
      `${instagramApiBase()}/me/subscribed_apps?subscribed_fields=messages`,
      { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } },
      fetchImpl,
    )
    return data?.success === true
  } catch (err) {
    console.warn('[instagram] webhook subscribe failed:', err instanceof Error ? err.message : err)
    return false
  }
}
