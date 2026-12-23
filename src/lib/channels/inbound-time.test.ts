import { describe, expect, it } from 'vitest'
import { classifyInboundTime } from './inbound-time'

const received = Date.parse('2026-12-22T12:00:00Z')
const receivedIso = new Date(received).toISOString()

describe('RF-KOM-002d-D19: classificação temporal independente dos ciclos', () => {
  it('normaliza segundos inteiros do WhatsApp', () => {
    expect(classifyInboundTime({
      timestamp: String(received / 1000), unit: 'seconds', serverReceivedAtMs: received,
    })).toEqual({ status: 'valid', source: 'provider', occurredAt: receivedIso })
  })

  it('normaliza milissegundos inteiros do Instagram', () => {
    expect(classifyInboundTime({
      timestamp: received, unit: 'milliseconds', serverReceivedAtMs: received,
    })).toEqual({ status: 'valid', source: 'provider', occurredAt: receivedIso })
  })

  it.each(['WhatsApp', 'Instagram', 'chat do site'])(
    '%s: ausência utiliza exclusivamente o recebimento informado pelo servidor',
    (channel) => {
      expect(classifyInboundTime({
        unit: channel === 'WhatsApp' ? 'seconds' : 'milliseconds',
        serverReceivedAtMs: received,
      })).toEqual({ status: 'absent', source: 'server', occurredAt: receivedIso })
    },
  )

  it.each([
    '1700000000xyz', '1.5', '1e9', ' 1700000000', '', '-1', -1, null,
    true, {}, Number.NaN, Number.POSITIVE_INFINITY, 1.25, Number.MAX_SAFE_INTEGER,
  ])('mantém timestamp presente inválido sem fallback: %s', (timestamp) => {
    expect(classifyInboundTime({
      timestamp, unit: 'seconds', serverReceivedAtMs: received,
    })).toEqual({
      status: 'invalid', source: 'provider', occurredAt: null, reason: 'invalid-timestamp',
    })
  })

  it('aceita a fronteira inclusiva de cinco minutos', () => {
    const timestamp = received + 300_000
    expect(classifyInboundTime({
      timestamp, unit: 'milliseconds', serverReceivedAtMs: received,
    })).toEqual({ status: 'valid', source: 'provider', occurredAt: new Date(timestamp).toISOString() })
  })

  it.each([received + 300_001, Date.parse('2099-01-01T00:00:00Z')])(
    'rejeita futuro maior que cinco minutos: %s',
    (timestamp) => {
      expect(classifyInboundTime({
        timestamp, unit: 'milliseconds', serverReceivedAtMs: received,
      })).toMatchObject({ status: 'invalid', reason: 'future', occurredAt: null })
    },
  )

  it('rejeita valor fora do intervalo sem RangeError', () => {
    expect(classifyInboundTime({
      timestamp: 8_640_000_000_000_001, unit: 'milliseconds', serverReceivedAtMs: received,
    })).toMatchObject({ status: 'invalid', reason: 'invalid-timestamp', occurredAt: null })
  })

  it('não inventa ativação para rejeitar horário histórico plausível', () => {
    expect(classifyInboundTime({
      timestamp: received - 86_400_000, unit: 'milliseconds', serverReceivedAtMs: received,
    })).toMatchObject({ status: 'valid', source: 'provider' })
  })

  it('rejeita anterior à ativação confiável', () => {
    expect(classifyInboundTime({
      timestamp: received - 1001, unit: 'milliseconds', serverReceivedAtMs: received,
      verifiedActivationAtMs: received - 1000,
    })).toMatchObject({ status: 'invalid', reason: 'before-activation', occurredAt: null })
  })

  it('aceita o instante exato da ativação confiável', () => {
    expect(classifyInboundTime({
      timestamp: received - 1000, unit: 'milliseconds', serverReceivedAtMs: received,
      verifiedActivationAtMs: received - 1000,
    })).toMatchObject({ status: 'valid' })
  })

  it('não converte recebimento inválido em data fictícia', () => {
    expect(classifyInboundTime({
      unit: 'milliseconds', serverReceivedAtMs: Number.NaN,
    })).toMatchObject({ status: 'invalid', source: 'server', reason: 'invalid-reception' })
  })

  it('não aceita registro de ativação incoerente com recebimento', () => {
    expect(classifyInboundTime({
      timestamp: received, unit: 'milliseconds', serverReceivedAtMs: received,
      verifiedActivationAtMs: received + 1,
    })).toMatchObject({ status: 'invalid', reason: 'invalid-activation' })
  })
})
