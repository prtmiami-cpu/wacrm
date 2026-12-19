import { describe, expect, it } from 'vitest'
import { parseSiteChannelInput } from './settings'

describe('parseSiteChannelInput', () => {
  it('exige nome ao criar', () => {
    expect(parseSiteChannelInput({}, { requireName: true })).toMatchObject({ ok: false })
    expect(parseSiteChannelInput({ name: ' Loja ' }, { requireName: true })).toEqual({ ok: true, value: { name: 'Loja' } })
  })

  it('normaliza domínios (texto ou lista), aceita *. e remove repetidos', () => {
    const r = parseSiteChannelInput(
      { allowed_origins: 'loja.com.br\nhttps://loja.com.br/ , *.loja.com.br' },
      { requireName: false },
    )
    expect(r).toEqual({ ok: true, value: { allowed_origins: ['https://loja.com.br', '*.loja.com.br'] } })
    expect(parseSiteChannelInput({ allowed_origins: ['ftp://x'] }, { requireName: false })).toMatchObject({ ok: false })
  })

  it('valida chaves liga/desliga e boas-vindas', () => {
    expect(parseSiteChannelInput({ chat_enabled: 'sim' }, { requireName: false })).toMatchObject({ ok: false })
    expect(parseSiteChannelInput({ chat_enabled: false, welcome_message: '  ' }, { requireName: false })).toEqual({
      ok: true,
      value: { chat_enabled: false, welcome_message: null },
    })
  })
})
