import { uuid } from '@/lib/marketing/core'
import { writeDashboard, badRequest, trimmed } from '@/lib/marketing/dashboard'
export async function POST(request: Request) {
  return writeDashboard(request, 'admin', async ({ db, accountId, body }) => {
    const { site, pipeline, stage, domain, seller } = body
    const title = trimmed(body.title),
      terms = trimmed(body.terms, 1000),
      welcome = trimmed(body.welcome, 4000),
      slug = trimmed(body.slug, 81)
    if (
      ![site, pipeline, stage, domain].every(uuid) ||
      (seller && !uuid(seller)) ||
      !title ||
      !terms ||
      !welcome ||
      !/^[-a-z0-9]{3,80}$/.test(slug) ||
      !Array.isArray(body.fields) ||
      !body.fields.every(uuid) ||
      body.fields.length > 20
    )
      return badRequest()
    const { data: fields } = await db
      .from('custom_fields')
      .select('id,field_name,field_type,field_options')
      .eq('account_id', accountId)
      .in('id', body.fields)
    if (fields?.length !== body.fields.length) return badRequest()
    const { data, error } = await db
      .from('mkt_assets')
      .insert({
        account_id: accountId,
        kind: 'form',
        family_id: crypto.randomUUID(),
        revision: 1,
        status: 'draft',
        site_channel_id: site,
        domain_id: domain,
        slug,
        settings: { title, terms, fields, pipeline, stage, seller: seller || null },
        blocks: {
          welcome,
          links: Array.from(new Set(welcome.match(/https:\/\/[^\s<>"']+/g) ?? [])).filter(
            (url) =>
              URL.canParse(url) &&
              !new URL(url).username &&
              !new URL(url).password &&
              !new URL(url).port
          ),
          hosts: Array.from(
            new Set(
              (welcome.match(/https:\/\/[^\s<>"']+/g) ?? [])
                .filter((url) => URL.canParse(url))
                .map((url) => new URL(url).hostname)
            )
          ),
        },
      })
      .select('id,settings,blocks')
      .single()
    return error ? badRequest(409) : Response.json(data)
  })
}
