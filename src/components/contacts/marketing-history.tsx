'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/use-auth'
type Entry = {
  kind: string
  occurred_at: string
  attributes: { offer?: string; utm?: { utm_source?: string } }
}
const labels: Record<string, string> = {
  conversion: 'Conversão',
  confirm: 'Inscrição confirmada',
  unsubscribe: 'Descadastro',
  complaint: 'Denúncia',
  accepted: 'E-mail aceito pelo servidor',
  failed: 'Falha',
  unknown: 'Envio sem confirmação',
  click: 'Clique',
  open: 'Abertura',
  hard_bounce: 'Devolução permanente',
  soft_bounce: 'Devolução temporária',
}
export function MarketingHistory({ id }: { id: string }) {
  const [items, setItems] = useState<Entry[]>([])
  const router = useRouter()
  const { accountRole } = useAuth()
  const [status, setStatus] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/marketing/contacts/' + id + '/events', { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : []))
      .then(setItems)
      .catch(() => {})
    return () => controller.abort()
  }, [id])
  if (!items.length) return null
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">Histórico de marketing</summary>
      {items.map((event, index) => (
        <p className="mt-2" key={index}>
          {new Date(event.occurred_at).toLocaleDateString('pt-BR')} ·{' '}
          {labels[event.kind] ?? event.kind} {event.attributes.offer}{' '}
          {event.attributes.utm?.utm_source}
        </p>
      ))}
      {accountRole === 'owner' && (
        <details className="mt-3">
          <summary>Solicitação do titular</summary>
          <form
            onSubmit={async (event) => {
              event.preventDefault()
              const values = new FormData(event.currentTarget)
              const action = values.get('action')
              if (
                action === 'erase' &&
                !window.confirm(
                  'Excluir este contato, as conversas e os dados de marketing? Esta operação é irreversível.'
                )
              )
                return
              const res = await fetch('/api/marketing/privacy/requests', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action,
                  contact: id,
                  protocol: values.get('protocol'),
                  verified: values.has('verified'),
                  retentionCleared: values.has('cleared'),
                }),
              })
              if (!res.ok) {
                setStatus('Solicitação não concluída. Confira as autorizações.')
                return
              }
              if (action === 'export') {
                const url = URL.createObjectURL(await res.blob())
                const link = document.createElement('a')
                link.href = url
                link.download = 'dados-marketing.json'
                link.click()
                URL.revokeObjectURL(url)
              } else {
                router.replace('/contacts')
                router.refresh()
              }
            }}
          >
            <label>
              Protocolo
              <input required name="protocol" className="block border p-2" />
            </label>
            <label className="block">
              <input required type="checkbox" name="verified" /> Identidade verificada
            </label>
            <label className="block">
              <input type="checkbox" name="cleared" /> Exclusão autorizada e sem retenção legal
            </label>
            <select aria-label="Operação" name="action">
              <option value="export">Exportar dados de marketing</option>
              <option value="erase">Excluir contato e histórico</option>
            </select>
            <button className="rounded border p-2">Executar</button>
            <p role="status">{status}</p>
          </form>
        </details>
      )}
    </details>
  )
}
