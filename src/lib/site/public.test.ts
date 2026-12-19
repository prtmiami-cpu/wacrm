import { describe, expect, it } from 'vitest'
import {
  formatFormMessage,
  generateSiteKey,
  generateVisitorToken,
  hashVisitorToken,
  isOriginAllowed,
  isWellFormedSiteKey,
  normalizeOrigin,
  validateChatText,
  validateFormSubmission,
} from './public'

describe('chaves e tokens', () => {
  it('chave do site tem formato fixo e é aleatória', () => {
    const a = generateSiteKey()
    expect(isWellFormedSiteKey(a)).toBe(true)
    expect(a).not.toBe(generateSiteKey())
    expect(isWellFormedSiteKey('site_../../x')).toBe(false)
    expect(isWellFormedSiteKey(42)).toBe(false)
  })

  it('token do visitante: só o hash é guardado', () => {
    const t = generateVisitorToken()
    expect(t.length).toBeGreaterThanOrEqual(40)
    expect(hashVisitorToken(t)).toMatch(/^[a-f0-9]{64}$/)
    expect(hashVisitorToken(t)).toBe(hashVisitorToken(t))
  })
})

describe('origens', () => {
  it('normaliza o que a equipe digita', () => {
    expect(normalizeOrigin('loja.com.br/')).toBe('https://loja.com.br')
    expect(normalizeOrigin('http://localhost:3000/x')).toBe('http://localhost:3000')
    expect(normalizeOrigin('ftp://x.com')).toBeNull()
    expect(normalizeOrigin('  ')).toBeNull()
  })

  it('lista vazia libera; lista preenchida restringe; *. libera subdomínios', () => {
    expect(isOriginAllowed('https://qualquer.com', [])).toBe(true)
    expect(isOriginAllowed('https://loja.com.br', ['https://loja.com.br'])).toBe(true)
    expect(isOriginAllowed('https://evil.com', ['https://loja.com.br'])).toBe(false)
    expect(isOriginAllowed(null, ['https://loja.com.br'])).toBe(false)
    expect(isOriginAllowed('https://blog.loja.com.br', ['*.loja.com.br'])).toBe(true)
    expect(isOriginAllowed('https://loja.com.br.evil.com', ['*.loja.com.br'])).toBe(false)
    expect(isOriginAllowed('http://loja.com.br', ['https://loja.com.br'])).toBe(false)
  })
})

describe('validateFormSubmission', () => {
  it('aceita nomes em português e guarda campos extras', () => {
    const r = validateFormSubmission({ nome: 'Ana', email: 'ANA@X.COM', telefone: '(11) 99999-0000', mensagem: 'Oi', empresa: 'ACME' })
    expect(r).toEqual({
      ok: true,
      value: { name: 'Ana', email: 'ana@x.com', phone: '(11) 99999-0000', message: 'Oi', extra: { empresa: 'ACME' }, pageUrl: null },
    })
  })

  it('exige e-mail ou telefone e valida formatos', () => {
    expect(validateFormSubmission({ name: 'Só nome' })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(validateFormSubmission({ email: 'sem-arroba' })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(validateFormSubmission({ phone: '123' })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(validateFormSubmission(null)).toMatchObject({ ok: false })
    expect(validateFormSubmission([1])).toMatchObject({ ok: false })
  })

  it('campo-isca preenchido = robô', () => {
    expect(validateFormSubmission({ email: 'a@b.com', website: 'http://spam' })).toEqual({ ok: false, reason: 'spam' })
  })

  it('corta textos longos e limita campos extras', () => {
    const extras = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, 'v']))
    const r = validateFormSubmission({ email: 'a@b.com', message: 'x'.repeat(10000), ...extras })
    if (!r.ok) throw new Error('esperava ok')
    expect(r.value.message).toHaveLength(4000)
    expect(Object.keys(r.value.extra)).toHaveLength(20)
  })

  it('texto da conversa lista os campos', () => {
    const text = formatFormMessage(
      { name: 'Ana', email: 'a@b.com', phone: null, message: 'Quero preço', extra: { plano: 'Pro' }, pageUrl: 'https://s/p' },
      'Site principal',
    )
    expect(text).toContain('Formulário do site (Site principal)')
    expect(text).toContain('Nome: Ana')
    expect(text).toContain('plano: Pro')
    expect(text).toContain('Quero preço')
    expect(text).toContain('Página: https://s/p')
  })
})

describe('validateChatText', () => {
  it('apara, recusa vazio e corta em 2000', () => {
    expect(validateChatText('  oi ')).toBe('oi')
    expect(validateChatText('   ')).toBeNull()
    expect(validateChatText(5)).toBeNull()
    expect(validateChatText('a'.repeat(3000))).toHaveLength(2000)
  })
})
