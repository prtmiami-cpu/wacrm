import { describe, expect, it, vi } from 'vitest'
import {
  InstagramApiError,
  buildInstagramMessage,
  fetchInstagramAccount,
  instagramApiBase,
  sendInstagramMessage,
} from './api'

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
}

describe('instagram api', () => {
  it('usa graph.instagram.com com versão válida', () => {
    expect(instagramApiBase('v25.0')).toBe('https://graph.instagram.com/v25.0')
    expect(instagramApiBase('lixo')).toMatch(/^https:\/\/graph\.instagram\.com\/v\d+\.\d$/)
  })

  it('monta texto e imagem e recusa texto vazio ou acima de 1000 bytes', () => {
    expect(buildInstagramMessage({ text: ' oi ' })).toEqual({ text: 'oi' })
    expect(buildInstagramMessage({ imageUrl: 'https://x/a.jpg' })).toEqual({
      attachments: [{ type: 'image', payload: { url: 'https://x/a.jpg' } }],
    })
    expect(() => buildInstagramMessage({ text: '  ' })).toThrow(InstagramApiError)
    expect(() => buildInstagramMessage({ text: 'é'.repeat(501) })).toThrow(/1000 bytes/)
  })

  it('envia para /<IG_ID>/messages com Bearer e devolve o message_id', async () => {
    const f = fakeFetch(200, { recipient_id: 'U1', message_id: 'mid.out' })
    const r = await sendInstagramMessage({ igUserId: 'BIZ', accessToken: 'tok', recipientId: 'U1', text: 'Olá' }, f)
    expect(r).toEqual({ messageId: 'mid.out' })
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(url).toMatch(/\/BIZ\/messages$/)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body as string)).toEqual({ recipient: { id: 'U1' }, message: { text: 'Olá' } })
  })

  it('erro da API vira InstagramApiError com a mensagem da Meta', async () => {
    const f = fakeFetch(400, { error: { message: 'Fora da janela', code: 10 } })
    await expect(
      sendInstagramMessage({ igUserId: 'BIZ', accessToken: 't', recipientId: 'U1', text: 'x' }, f),
    ).rejects.toMatchObject({ message: 'Fora da janela', status: 400, code: 10 })
  })

  it('confere o token e lê a conta', async () => {
    const f = fakeFetch(200, { user_id: '178', username: 'loja' })
    expect(await fetchInstagramAccount('tok', f)).toEqual({ igUserId: '178', username: 'loja' })
  })
})
