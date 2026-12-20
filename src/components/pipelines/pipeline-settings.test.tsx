import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { expect, test, vi } from 'vitest'
import type { Pipeline, PipelineStage } from '@/types'
import messages from '../../../messages/pt.json'
import { PipelineSettings } from './pipeline-settings'
import { buildStageUpdateRows } from '@/lib/pipelines/stage-sync'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))
// Renderizar o conteúdo sem o portal do modal.
vi.mock('@/components/ui/dialog', () => {
  const container = ({ children }: React.PropsWithChildren) => children
  return { Dialog: container, DialogContent: container, DialogHeader: container,
    DialogTitle: container, DialogFooter: container }
})

test('RF-KOM-002a-T01 Entrada só oferece a chave de ativação e as etapas editáveis começam em 1', () => {
  const normal = { id: 's', name: 'Proposta', kind: 'normal', position: 2, color: '#123456' } as PipelineStage
  expect(buildStageUpdateRows([normal], new Set(['s']), 1)[0].position).toBe(1)
  for (const enabled of [true, false]) {
    const incoming = { id: 'i', name: 'Entrada', kind: 'incoming', incoming_enabled: enabled, position: 0 } as PipelineStage
    const html = renderToStaticMarkup(
      <NextIntlClientProvider messages={messages} locale="pt" timeZone="UTC">
        <PipelineSettings open pipeline={{id:'p',name:'Funil'} as Pipeline} stages={[incoming, normal]}
          onOpenChange={vi.fn()} onPipelinesChanged={vi.fn()} onStagesChanged={vi.fn()} onCreateNewPipeline={vi.fn()} />
      </NextIntlClientProvider>
    )
    expect(html).toContain('role="switch"')
    expect(html).toContain(`aria-checked="${enabled}"`)
    expect(html).not.toContain('value="Entrada"')
    expect(html).toContain('value="Proposta"')
    expect(html.split(messages.Pipelines.settings.dragToReorder)).toHaveLength(2)
  }
})
