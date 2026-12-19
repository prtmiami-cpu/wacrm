import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { instagramAppSecrets, parseInstagramWebhook, verifyInstagramSignature, type InstagramWebhookBody } from './webhook'

const sign = (body: string, secret: string) =>
  'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex')

describe('verifyInstagramSignature', () => {
  const body = '{"object":"instagram"}'

  it('aceita assinatura certa e recusa errada ou ausente', () => {
    expect(verifyInstagramSignature(body, sign(body, 's1'), ['s1'])).toBe(true)
    expect(verifyInstagramSignature(body, sign(body, 'outro'), ['s1'])).toBe(false)
    expect(verifyInstagramSignature(body, null, ['s1'])).toBe(false)
    expect(verifyInstagramSignature(body + ' ', sign(body, 's1'), ['s1'])).toBe(false)
  })

  it('sem segredo configurado recusa tudo', () => {
    expect(verifyInstagramSignature(body, sign(body, ''), [])).toBe(false)
  })

  it('aceita qualquer um de vários segredos', () => {
    expect(verifyInstagramSignature(body, sign(body, 'b'), ['a', 'b'])).toBe(true)
  })

  it('INSTAGRAM_APP_SECRET tem prioridade sobre META_APP_SECRET', () => {
    expect(instagramAppSecrets({ INSTAGRAM_APP_SECRET: 'ig', META_APP_SECRET: 'meta' } as unknown as NodeJS.ProcessEnv)).toEqual(['ig'])
    expect(instagramAppSecrets({ META_APP_SECRET: 'm1, m2' } as unknown as NodeJS.ProcessEnv)).toEqual(['m1', 'm2'])
    expect(instagramAppSecrets({} as unknown as NodeJS.ProcessEnv)).toEqual([])
  })
})

const wrap = (messaging: unknown[], id = 'BIZ'): InstagramWebhookBody => ({
  object: 'instagram',
  entry: [{ id, time: 1766145600000, messaging: messaging as NonNullable<InstagramWebhookBody['entry']>[number]['messaging'] }],
})

describe('parseInstagramWebhook', () => {
  it('extrai texto com remetente, conta e horário', () => {
    const out = parseInstagramWebhook(
      wrap([{ sender: { id: 'U1' }, recipient: { id: 'BIZ' }, timestamp: 1766145600000, message: { mid: 'm1', text: 'Oi!' } }]),
    )
    expect(out).toEqual([
      {
        businessId: 'BIZ',
        senderId: 'U1',
        mid: 'm1',
        text: 'Oi!',
        contentType: 'text',
        mediaUrl: null,
        receivedAt: new Date(1766145600000).toISOString(),
      },
    ])
  })

  it('imagem vira content_type image com o link', () => {
    const [m] = parseInstagramWebhook(
      wrap([{ sender: { id: 'U1' }, recipient: { id: 'BIZ' }, message: { mid: 'm2', attachments: [{ type: 'image', payload: { url: 'https://cdn/x.jpg' } }] } }]),
    )
    expect(m).toMatchObject({ contentType: 'image', mediaUrl: 'https://cdn/x.jpg', text: null })
  })

  it('compartilhamento vira texto com o link', () => {
    const [m] = parseInstagramWebhook(
      wrap([{ sender: { id: 'U1' }, recipient: { id: 'BIZ' }, message: { mid: 'm3', attachments: { type: 'share', payload: { url: 'https://ig/p/1' } } } }]),
    )
    expect(m).toMatchObject({ contentType: 'text', text: 'https://ig/p/1', mediaUrl: null })
  })

  it('ignora eco, apagada, para si mesmo, sem mid e objeto errado', () => {
    expect(
      parseInstagramWebhook(
        wrap([
          { sender: { id: 'BIZ' }, recipient: { id: 'U1' }, message: { mid: 'e', text: 'eco', is_echo: true } },
          { sender: { id: 'U1' }, recipient: { id: 'BIZ' }, message: { mid: 'd', is_deleted: true } },
          { sender: { id: 'BIZ' }, recipient: { id: 'BIZ' }, message: { mid: 's', text: 'eu' } },
          { sender: { id: 'U1' }, recipient: { id: 'BIZ' }, message: { text: 'sem mid' } },
          { sender: { id: 'U1' }, recipient: { id: 'BIZ' }, read: { mid: 'x' } },
        ]),
      ),
    ).toEqual([])
    expect(parseInstagramWebhook({ object: 'page', entry: [] })).toEqual([])
    expect(parseInstagramWebhook({} as never)).toEqual([])
  })

  it('mensagem não suportada fica registrada com aviso', () => {
    const [m] = parseInstagramWebhook(
      wrap([{ sender: { id: 'U1' }, recipient: { id: 'BIZ' }, message: { mid: 'u', is_unsupported: true } }]),
    )
    expect(m.text).toMatch(/não suportada/)
  })
})
