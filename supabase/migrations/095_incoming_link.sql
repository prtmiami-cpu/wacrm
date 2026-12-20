-- RF-KOM-002b/002e. A análise liga conversa e negócio sem substituir a
-- conversa original do destino. Os IDs históricos sobrevivem ao DELETE.
alter table public.incoming_analyses
  add column linked_deal_id uuid,
  add column linked_by uuid,
  add column linked_at timestamptz,
  add column released_contact_id uuid,
  add column destination_contact_id uuid,
  add column removed_provisional_id uuid,
  add column detected_deal_id uuid,
  add column selection_version integer,
  add column distinct_confirmed boolean,
  add constraint incoming_link_complete check (
    (linked_deal_id is null and linked_at is null and linked_by is null
      and released_contact_id is null and destination_contact_id is null
      and removed_provisional_id is null and detected_deal_id is null
      and selection_version is null and distinct_confirmed is null)
    or (linked_deal_id is not null and linked_at is not null and linked_by is not null
      and released_contact_id is not null and destination_contact_id is not null
      and distinct_confirmed is not null and distinct_confirmed=(released_contact_id<>destination_contact_id)
      and (target_deal_id is null or linked_deal_id=target_deal_id)
      and provisional_deal_id is null and rejected_deal_id is null
      and duplicate=(removed_provisional_id is null)
      and selection_version is not null and selection_version>=0)
  );
create unique index incoming_removed on public.incoming_analyses(account_id,removed_provisional_id)
  where removed_provisional_id is not null;

-- A mesma decisão terminal bloqueia aceitar/recusar após o vínculo.
alter table public.incoming_decisions drop constraint incoming_decisions_action_check,
  add constraint incoming_decisions_action_check check (action in ('accept','reject','link'));

-- Busca D1, separada dos candidatos de duplicidade D6. A leitura usa RLS.
create function public.incoming_link_options(p_analysis uuid,p_search text,p_offset integer)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  select jsonb_build_object('source',c.contact_id,'source_name',src.name,
    'version',coalesce(last_choice.version,0),'selected',last_choice.live_deal_id,
    'options',coalesce((select jsonb_agg(opt) from (
      select d.id,d.title,d.contact_id,t.name as contact_name,p.name as pipeline
      from deals d join pipeline_stages s on s.id=d.stage_id and s.pipeline_id=d.pipeline_id
      join pipelines p on p.id=d.pipeline_id and p.account_id=d.account_id
      join contacts t on t.id=d.contact_id and t.account_id=d.account_id
      where d.account_id=i.account_id and d.status='open' and s.kind='normal'
        and (strpos(lower(d.title),lower(p_search))>0 or strpos(lower(t.name),lower(p_search))>0
          or d.id::text like lower(p_search)||'%')
      order by (d.id=last_choice.live_deal_id) desc nulls last,
        (d.contact_id=c.contact_id) desc,d.title,d.id limit 21 offset greatest(0,p_offset)
    ) opt),'[]'::jsonb))
  from incoming_analyses i join conversations c on c.id=i.conversation_id and c.account_id=i.account_id
  join contacts src on src.id=c.contact_id and src.account_id=i.account_id
  left join lateral (select version,live_deal_id from incoming_selections
    where account_id=i.account_id and analysis_id=i.id order by version desc limit 1) last_choice on true
  where i.id=p_analysis and i.linked_at is null and i.rejected_deal_id is null
    and (i.duplicate or exists (select from deals d join pipeline_stages s on s.id=d.stage_id
      where d.account_id=i.account_id and d.id=i.provisional_deal_id and d.status='open' and s.kind='incoming'))
    and not exists (select from incoming_analyses n where n.account_id=i.account_id
      and n.conversation_id=i.conversation_id and n.cycle>i.cycle)
$$;

create function public.link_incoming(p_account uuid,p_chat uuid,p_analysis uuid,p_deal uuid,
  p_version integer,p_source uuid,p_destination uuid,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  a incoming_analyses%rowtype;
  dest deals%rowtype;
  source_id uuid;
  old_id uuid;
  latest integer;
  conflict constant jsonb := '{"status":409}';
begin
  if not is_account_member(p_account,'agent') or not exists (
    select from accounts where id=p_account and (plan_status='active'
      or (plan_status='trialing' and trial_ends_at>now())
      or (plan_status='past_due' and (past_due_since is null or past_due_since>now()-interval '7 days')))
  ) then raise insufficient_privilege; end if;

  -- Mesma ordem de bloqueio de decide_incoming (093) na disputa por um cartão.
  select provisional_deal_id into old_id from incoming_analyses
    where account_id=p_account and conversation_id=p_chat and id=p_analysis;
  if not found then return jsonb_build_object('status',404); end if;
  if old_id is not null then
    perform 1 from deals where account_id=p_account and id=old_id for update;
  end if;
  select * into a from incoming_analyses where account_id=p_account and conversation_id=p_chat
    and id=p_analysis for update;
  if not found then return conflict; end if;
  select contact_id into source_id from conversations where account_id=p_account and id=p_chat for share;
  if source_id is distinct from p_source or a.rejected_deal_id is not null or exists (
    select from incoming_analyses where account_id=p_account and conversation_id=p_chat and cycle>a.cycle
  ) then return conflict; end if;
  if a.linked_at is not null and a.linked_deal_id<>p_deal then return conflict; end if;

  select d.* into dest from deals d join pipeline_stages s on s.id=d.stage_id and s.pipeline_id=d.pipeline_id
    join pipelines p on p.id=d.pipeline_id and p.account_id=d.account_id
    join contacts t on t.id=d.contact_id and t.account_id=d.account_id
    where d.account_id=p_account and d.id=p_deal and d.status='open' and s.kind='normal'
    for share of d,s,t,p;
  if not found or dest.contact_id is distinct from p_destination then return conflict; end if;
  if source_id<>dest.contact_id and p_confirm is not true then
    return jsonb_build_object('status',409,'reason','confirmation_required');
  end if;
  if a.linked_at is not null then
    if a.released_contact_id<>source_id or a.destination_contact_id<>dest.contact_id
      or a.target_deal_id is distinct from p_deal then return conflict; end if;
    return jsonb_build_object('status',200,'deal',to_jsonb(dest));
  end if;

  select coalesce(max(version),0) into latest from incoming_selections
    where account_id=p_account and analysis_id=a.id;
  if latest is distinct from p_version then return conflict; end if;
  if not a.duplicate then
    if a.provisional_deal_id is null or a.provisional_deal_id is distinct from old_id or not exists (
      select from deals d join pipeline_stages s on s.id=d.stage_id and s.pipeline_id=d.pipeline_id
      where d.id=old_id and d.account_id=p_account and d.contact_id=source_id
        and d.conversation_id=p_chat and d.inbound_message_id=a.origin_message_id
        and s.kind='incoming' and d.status='open' for share of s
    ) or exists (select from incoming_decisions where account_id=p_account and deal_id=old_id)
    then return conflict; end if;
    insert into incoming_decisions(account_id,deal_id,action) values(p_account,old_id,'link');
    delete from deals where account_id=p_account and id=old_id;
    if not found then raise check_violation; end if;
  elsif a.provisional_deal_id is not null then return conflict;
  end if;

  update incoming_analyses set linked_deal_id=dest.id,target_deal_id=dest.id,
    detected_deal_id=a.target_deal_id,removed_provisional_id=a.provisional_deal_id,
    released_contact_id=source_id,destination_contact_id=dest.contact_id,
    distinct_confirmed=(source_id<>dest.contact_id),linked_by=auth.uid(),
    linked_at=clock_timestamp(),updated_at=now(),selection_version=latest
    where account_id=p_account and id=a.id;
  if not found then raise check_violation; end if;
  return jsonb_build_object('status',200,'deal',to_jsonb(dest));
end $$;
revoke all on function public.incoming_link_options(uuid,text,integer) from public,anon;
revoke all on function public.link_incoming(uuid,uuid,uuid,uuid,integer,uuid,uuid,boolean) from public,anon;
grant execute on function public.incoming_link_options(uuid,text,integer) to authenticated;
grant execute on function public.link_incoming(uuid,uuid,uuid,uuid,integer,uuid,uuid,boolean) to authenticated;

-- A exclusão posterior do destino anula a FK ativa. Não reabrir a seleção da 094.
create or replace function public.incoming_candidates(p_analysis uuid) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'version',coalesce(last_choice.version,0),
    'selected',last_choice.original_deal_id,
    'live',last_choice.live_deal_id,
    'candidates',coalesce((
      select jsonb_agg(jsonb_build_object('id',d.id,'title',d.title) order by d.created_at,d.id)
      from deals d where d.account_id=i.account_id and d.contact_id=c.contact_id and d.status='open'
    ),'[]'::jsonb))
  from incoming_analyses i join conversations c on c.account_id=i.account_id and c.id=i.conversation_id
  left join lateral (
    select version,original_deal_id,live_deal_id from incoming_selections s
    where s.account_id=i.account_id and s.analysis_id=i.id order by version desc limit 1
  ) last_choice on true
  where i.id=p_analysis and i.linked_at is null and i.multiple_open and i.target_deal_id is null
    and not exists (select from incoming_analyses n where n.account_id=i.account_id
      and n.conversation_id=i.conversation_id and n.cycle>i.cycle)
$$;

-- PostgREST traduz PT409 para HTTP 409. O cliente não fornece conta,
-- autor ou data. Bloquear a análise antes de comparar a versão observada.
create or replace function public.select_incoming_candidate(p_analysis uuid,p_deal uuid,p_version integer)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  item incoming_analyses%rowtype;
  previous incoming_selections%rowtype;
  person uuid;
begin
  select * into item from incoming_analyses
    where id=p_analysis and is_account_member(account_id,'agent') for update;
  if not found or not exists (
    select from accounts where id=item.account_id and (plan_status='active'
      or (plan_status='trialing' and trial_ends_at>now())
      or (plan_status='past_due' and (past_due_since is null or past_due_since>now()-interval '7 days')))
  ) then raise insufficient_privilege; end if;

  select contact_id into person from conversations
    where account_id=item.account_id and id=item.conversation_id for share;
  if item.linked_at is not null or not item.multiple_open or item.target_deal_id is not null or exists (
    select from incoming_analyses where account_id=item.account_id
      and conversation_id=item.conversation_id and cycle>item.cycle
  ) then raise sqlstate 'PT409' using message='inactive_analysis'; end if;

  perform 1 from deals where account_id=item.account_id and id=p_deal
    and contact_id=person and status='open' for share;
  if not found then raise sqlstate 'PT409' using message='ineligible_candidate'; end if;

  select * into previous from incoming_selections where account_id=item.account_id
    and analysis_id=item.id order by version desc limit 1;
  if previous.live_deal_id=p_deal then return previous.version; end if;
  if p_version is distinct from coalesce(previous.version,0) then
    raise sqlstate 'PT409' using message='stale_selection';
  end if;
  insert into incoming_selections(account_id,analysis_id,version,original_deal_id,live_deal_id,selected_by)
    values(item.account_id,item.id,p_version+1,p_deal,p_deal,auth.uid());
  return p_version+1;
end $$;

revoke all on function public.incoming_candidates(uuid) from public,anon;
revoke all on function public.select_incoming_candidate(uuid,uuid,integer) from public,anon;
grant execute on function public.incoming_candidates(uuid) to authenticated;
grant execute on function public.select_incoming_candidate(uuid,uuid,integer) to authenticated;
