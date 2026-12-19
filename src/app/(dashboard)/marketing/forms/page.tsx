import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { hasMinRole } from '@/lib/auth/roles'
import { Manager } from './manager'
export default async function Marketing() {
  const { accountId: a, role } = await requireRole('viewer')
  if (!hasMinRole(role, 'admin'))
    return <p className="p-8">A publicação de formulários requer acesso de administrador.</p>
  const db = supabaseAdmin()
  const [sites, fields, people, pipes, domains, forms, reviews] = await Promise.all([
    db.from('site_channels').select('id,name').eq('account_id', a).eq('form_enabled', true),
    db.from('custom_fields').select('id,field_name').eq('account_id', a),
    db.from('profiles').select('id,full_name').eq('account_id', a).neq('account_role', 'viewer'),
    db.from('pipelines').select('id,name,pipeline_stages(id,name,position)').eq('account_id', a),
    db
      .from('mkt_domains')
      .select('id,host,status,diagnostics')
      .eq('account_id', a)
      .eq('purpose', 'email'),
    db
      .from('mkt_assets')
      .select('id,slug,settings,status,blocks')
      .eq('account_id', a)
      .eq('kind', 'form')
      .order('created_at', { ascending: false }),
    db
      .from('form_submissions')
      .select('id', { head: true, count: 'exact' })
      .eq('account_id', a)
      .eq('review_needed', true),
  ])
  if (
    !sites.data ||
    !fields.data ||
    !people.data ||
    !pipes.data ||
    !domains.data ||
    !forms.data ||
    reviews.error
  )
    return <p className="p-8">Marketing indisponível. Confira a instalação da migration 086.</p>
  return (
    <Manager
      sites={sites.data}
      fields={fields.data.map((x) => ({ id: x.id, name: x.field_name }))}
      people={people.data.map((x) => ({ id: x.id, name: x.full_name }))}
      pipes={pipes.data}
      domains={domains.data}
      forms={forms.data}
      reviews={reviews.count ?? 0}
    />
  )
}
