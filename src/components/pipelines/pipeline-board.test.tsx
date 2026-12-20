import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { expect, test, vi } from 'vitest'
import type { Deal, PipelineStage } from '@/types'
import messages from '../../../messages/pt.json'
import { PipelineBoard } from './pipeline-board'

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ defaultCurrency: 'BRL' }) }))

test('RF-KOM-002-T01/T06 somente cartões abertos em Entrada com permissão mostram as decisões', () => {
  function render(kind: string, status: string, writable: boolean) {
    const stage = { id: 'stage', kind, position: 0, name: 'Entrada' } as PipelineStage
    const deal = { id: 'deal', stage_id: stage.id, status, value: 12, currency: 'BRL', title: 'Teste' } as Deal
    return renderToStaticMarkup(
      <NextIntlClientProvider messages={messages} locale="pt" timeZone="UTC">
        <PipelineBoard stages={[stage]} deals={[deal]} onDealMoved={vi.fn()} onAddDeal={vi.fn()}
          onEditDeal={vi.fn()} onIncomingChange={writable ? vi.fn() : undefined} />
      </NextIntlClientProvider>
    )
  }
  const card = render('incoming', 'open', true)
  expect(card).toContain('Aceitar')
  expect(card).toContain('Recusar')
  expect(render('normal', 'open', true)).not.toMatch(/Aceitar|Recusar/)
  expect(render('incoming', 'lost', true)).not.toMatch(/Aceitar|Recusar/)
  expect(render('incoming', 'open', false)).not.toMatch(/Aceitar|Recusar/)
})

test('RF-KOM-002a-T05 Entrada desativada exibe as decisões dos cartões pendentes', () => {
  const stage = { id: 'stage', kind: 'incoming', incoming_enabled: false, position: 0, name: 'Entrada' } as PipelineStage
  const deal = { id: 'deal', stage_id: stage.id, status: 'open', value: 12, currency: 'BRL', title: 'Pendente' } as Deal
  const html = renderToStaticMarkup(
    <NextIntlClientProvider messages={messages} locale="pt" timeZone="UTC">
      <PipelineBoard stages={[stage]} deals={[deal]} onDealMoved={vi.fn()} onAddDeal={vi.fn()}
        onEditDeal={vi.fn()} onIncomingChange={vi.fn()} />
    </NextIntlClientProvider>
  )
  for (const text of ['Entrada', 'Desativada', 'Pendente', 'Aceitar', 'Recusar']) expect(html).toContain(text)
})
