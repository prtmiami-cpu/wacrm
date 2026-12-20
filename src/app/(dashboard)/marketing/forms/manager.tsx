'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Globe, FileText, ArrowRight } from 'lucide-react'
type Choice = { id: string; name: string }
type Props = {
  sites: Choice[]
  fields: Choice[]
  people: Choice[]
  pipes: (Choice & { pipeline_stages: (Choice & { position: number })[] })[]
  domains: { id: string; host: string; status: string; diagnostics: Record<string, boolean> }[]
  forms: {
    id: string
    slug: string
    status: string
    settings: { title: string; terms: string; fields: { id: string; field_name: string }[] }
    blocks: { welcome: string }
  }[]
  reviews: number
}
const card = 'rounded-xl border bg-card p-5 space-y-4 shadow-sm'
const control = 'block w-full rounded-lg border bg-background p-2 mt-1 text-sm'
function choices(rows: Choice[]) {
  return rows.map((row) => (
    <option key={row.id} value={row.id}>
      {row.name}
    </option>
  ))
}
export function Manager({ sites, fields, people, pipes, domains, forms, reviews }: Props) {
  const router = useRouter()
  const [pipeline, setPipeline] = useState(pipes[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [origin, setOrigin] = useState('')
  const [stats, setStats] = useState<Record<string, number>>({})
  useEffect(() => {
    setOrigin(window.location.origin)
    fetch('/api/marketing/reports')
      .then((response) => (response.ok ? response.json() : {}))
      .then(setStats)
      .catch(() => setNote('Relatório indisponível.'))
  }, [])
  async function post(path: string, body: object) {
    setBusy(true)
    setNote('Salvando…')
    try {
      const res = await fetch('/api/marketing/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw Error()
      setNote(
        path === 'domains'
          ? 'Diagnóstico atualizado.'
          : path === 'assets'
            ? 'Rascunho salvo. Revise os dados antes de publicar.'
            : 'Publicado. Copie o código de incorporação.'
      )
      router.refresh()
    } catch {
      setNote('Não foi possível salvar. Confira o endereço, o canal e a etapa.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-5 py-7 text-sm">
      <header>
        <p className="text-muted-foreground">Marketing / Captação</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Formulários e boas-vindas</h1>
      </header>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Publicados', forms.filter((item) => item.status === 'published').length],
          ['Para revisão', reviews],
          ['Na fila', stats.queued],
          ['Aceitos pelo servidor', stats.accepted],
        ].map(([label, value]) => (
          <div className="bg-card rounded-xl border p-4" key={label}>
            <p className="text-muted-foreground">{label}</p>
            <strong className="text-2xl">{value ?? '—'}</strong>
          </div>
        ))}
      </section>
      {stats.unknown || stats.failed || stats.blocked ? (
        <p role="alert" className="rounded-lg border p-3">
          Acompanhe a fila · {stats.blocked} bloqueados · {stats.failed} falhas · {stats.unknown}{' '}
          sem confirmação. Confira o servidor antes de reenviar.
        </p>
      ) : null}
      <p role="status" className="text-sm font-medium">
        {note}
      </p>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-5">
          <section className={card}>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Globe size={18} />
              Domínio de envio
            </h2>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                post('domains', Object.fromEntries(new FormData(event.currentTarget)))
              }}
            >
              <Input
                name="host"
                placeholder="news.exemplo.com.br"
                aria-label="Domínio de envio"
                required
              />
              <Button disabled={busy}>Verificar</Button>
            </form>
            {domains.map((domain) => (
              <div key={domain.id}>
                <strong>{domain.host}</strong> ·{' '}
                {domain.status === 'verified'
                  ? 'Verificado'
                  : domain.status === 'paused'
                    ? 'Pausado'
                    : 'Envio bloqueado'}
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(domain.diagnostics).map(([key, value]) => (
                    <span key={key} className="bg-muted rounded-md px-2 py-1">
                      {key} {value ? '✓' : 'pendente'}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            <p className="text-muted-foreground">
              A captura funciona com o envio bloqueado. O disparo exige autorização contratual e
              validação técnica do servidor.
            </p>
          </section>
          <form
            className={card}
            onSubmit={(event) => {
              event.preventDefault()
              const formData = new FormData(event.currentTarget)
              post('assets', { ...Object.fromEntries(formData), fields: formData.getAll('fields') })
            }}
          >
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <FileText size={18} />
              Nova oferta
            </h2>
            <label className="block">
              Título
              <Input required name="title" maxLength={120} />
            </label>
            <label className="block">
              Endereço após /f/
              <Input
                required
                name="slug"
                pattern={'[a-z0-9\\-]{3,80}'}
                placeholder="visita-guiada"
              />
            </label>
            <label className="block">
              Canal do site
              <select required className={control} name="site">
                {choices(sites)}
              </select>
            </label>
            <label className="block">
              Remetente
              <select required className={control} name="domain">
                {choices(domains.map((domain) => ({ id: domain.id, name: domain.host })))}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Funil
                <select
                  name="pipeline"
                  required
                  className={control}
                  value={pipeline}
                  onChange={(event) => setPipeline(event.target.value)}
                >
                  {choices(pipes)}
                </select>
              </label>
              <label>
                Etapa
                <select required key={pipeline} name="stage" className={control}>
                  {choices(
                    [
                      ...(pipes.find((pipelineOption) => pipelineOption.id === pipeline)
                        ?.pipeline_stages ?? []),
                    ].sort((left, right) => left.position - right.position)
                  )}
                </select>
              </label>
            </div>
            <label className="block">
              Responsável
              <select className={control} name="seller">
                <option value="">Sem atribuição</option>
                {choices(people)}
              </select>
            </label>
            <fieldset>
              <legend>Campos adicionais da ficha</legend>
              {fields.map((field) => (
                <label key={field.id} className="block py-1">
                  <input type="checkbox" name="fields" value={field.id} /> {field.name}
                </label>
              ))}
            </fieldset>
            <label className="block">
              Aviso de privacidade
              <textarea required name="terms" maxLength={1000} className={control} />
            </label>
            <label className="block">
              Mensagem de boas-vindas
              <textarea required name="welcome" maxLength={4000} className={control} />
            </label>
            {(!sites.length || !pipes.length || !domains.length) && (
              <p>Cadastre um canal de site, um funil com etapa e um domínio antes de salvar.</p>
            )}
            <Button type="submit" disabled={busy}>
              Salvar rascunho <ArrowRight size={16} />
            </Button>
          </form>
        </div>
        <section className={card}>
          <h2 className="text-base font-semibold">Suas ofertas</h2>
          {!forms.length && (
            <p className="text-muted-foreground">
              Os rascunhos e os links publicados aparecerão aqui.
            </p>
          )}
          {forms.map((form) => (
            <article key={form.id} className="space-y-3 border-t pt-4">
              <h3 className="font-semibold">{form.settings.title}</h3>
              <details>
                <summary className="cursor-pointer">Revisar formulário e mensagem</summary>
                <p>
                  Nome · E-mail · Telefone{' '}
                  {form.settings.fields.map((item) => ' · ' + item.field_name)}
                </p>
                <p>{form.settings.terms}</p>
                <p className="mt-2 whitespace-pre-wrap">{form.blocks.welcome}</p>
              </details>
              {form.status === 'draft' ? (
                <Button disabled={busy} onClick={() => post('assets/' + form.id + '/publish', {})}>
                  Publicar
                </Button>
              ) : (
                <>
                  <a
                    className="underline"
                    target="_blank"
                    rel="noreferrer"
                    href={'/f/' + form.slug}
                  >
                    Abrir /f/{form.slug}
                  </a>
                  <textarea
                    aria-label="Código de incorporação"
                    readOnly
                    onFocus={(event) => event.target.select()}
                    className={control}
                    value={
                      '<iframe title="Formulário" width="100%" height="760" src="' +
                      origin +
                      '/f/' +
                      form.slug +
                      '"></iframe>'
                    }
                  />
                </>
              )}
            </article>
          ))}
        </section>
      </div>
    </main>
  )
}
