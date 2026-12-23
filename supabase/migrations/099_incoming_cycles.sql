-- RF-KOM-002d D9/D10/D15/D16. Separar identidade histórica e referência operacional.
-- A migração só preserva a relação explícita que ainda existe na FK da 092.
alter table public.incoming_analyses
  add column live_conversation_id uuid,
  add column predecessor_id uuid,
  add column predates_cycle_tracking boolean not null default true;
update public.incoming_analyses set live_conversation_id=conversation_id;
alter table public.incoming_analyses
  drop constraint incoming_analyses_account_id_conversation_id_fkey,
  add foreign key(account_id,live_conversation_id) references public.conversations(account_id,id)
    on delete set null (live_conversation_id),
  add constraint analysis_live_conversation check (
    live_conversation_id is null or live_conversation_id=conversation_id),
  add column predecessor_cycle integer generated always as (
    case when predecessor_id is not null then cycle-1 else null end) stored,
  add unique(account_id,conversation_id,cycle,id),
  add unique(account_id,predecessor_id),
  add foreign key(account_id,conversation_id,predecessor_cycle,predecessor_id)
    references public.incoming_analyses(account_id,conversation_id,cycle,id),
  add constraint analysis_predecessor_required check (
    (cycle=1 and predecessor_id is null) or
    (cycle>1 and (predecessor_id is not null or predates_cycle_tracking)));
alter table public.incoming_analyses alter column predates_cycle_tracking set default false;
create index analyses_live_chat on public.incoming_analyses(account_id,live_conversation_id);

-- A Entrada desativada continua sem análise pendente, mas a recusa
-- não pode ser consumida de novo quando o negócio normal for excluído.
create table public.incoming_cycle_consumptions (
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null,
  cycle integer not null check(cycle>1),
  predecessor_cycle integer generated always as (cycle-1) stored,
  predecessor_id uuid not null,
  origin_message_id uuid not null,
  normal_deal_id uuid not null,
  occurred_at timestamptz not null check(isfinite(occurred_at)),
  created_at timestamptz not null default clock_timestamp(),
  primary key(account_id,predecessor_id),
  unique(account_id,conversation_id,cycle),
  unique(account_id,origin_message_id),
  foreign key(account_id,conversation_id,predecessor_cycle,predecessor_id)
    references public.incoming_analyses(account_id,conversation_id,cycle,id)
);
alter table public.incoming_cycle_consumptions enable row level security;
revoke all on public.incoming_cycle_consumptions from public,anon,authenticated;
grant select on public.incoming_cycle_consumptions to authenticated,service_role;
create policy cycle_consumptions_read on public.incoming_cycle_consumptions
  for select to authenticated using (is_account_member(account_id));

-- D11: prova prospectiva, inclusive para criação direta em etapa normal.
-- O evento permanece consumido mesmo se o negócio ou chat for excluído.
create table public.incoming_automatic_deals (
  account_id uuid not null references public.accounts(id) on delete cascade,
  origin_message_id uuid not null,
  deal_id uuid not null,
  conversation_id uuid not null,
  contact_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(account_id,origin_message_id),
  unique(account_id,deal_id)
);
alter table public.incoming_automatic_deals enable row level security;
revoke all on public.incoming_automatic_deals from public,anon,authenticated;
grant select on public.incoming_automatic_deals to service_role;

create function public.guard_incoming_automatic_deal() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then
    if exists (select from accounts where id=old.account_id) then raise check_violation; end if;
    return old;
  elsif tg_op='UPDATE' then raise check_violation; end if;
  if not exists(select from deals d join messages m on m.id=d.inbound_message_id
    where d.account_id=new.account_id and d.id=new.deal_id and d.inbound_message_id=new.origin_message_id
      and d.conversation_id=new.conversation_id and d.contact_id=new.contact_id
      and m.conversation_id=d.conversation_id and m.sender_type='customer')
  then raise check_violation; end if;
  return new;
end $$;
revoke all on function public.guard_incoming_automatic_deal() from public,anon,authenticated;
create trigger guard_incoming_automatic_deal before insert or update or delete
  on public.incoming_automatic_deals for each row execute function public.guard_incoming_automatic_deal();

-- Uma associação nova exige prova de recusa e mensagem posterior da
-- mesma conversa. A referência composta é a proteção estrutural (D16).
-- O bloqueio também exclui uma corrida entre análise e consumo normal.
create function public.assert_incoming_successor(p_account uuid,p_chat uuid,p_cycle integer,
  p_previous uuid,p_message uuid) returns timestamptz
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  occurred timestamptz;
begin
  perform lock_incoming_flow(p_account,p_chat);
  select m.inbound_occurred_at into occurred
    from incoming_analyses a
    join incoming_decisions r on r.account_id=a.account_id and r.deal_id=a.rejected_deal_id
    join messages m on m.conversation_id=a.live_conversation_id and m.id=p_message
    where a.account_id=p_account and a.conversation_id=p_chat and a.cycle=p_cycle-1
      and a.id=p_previous and a.live_conversation_id=p_chat and r.action='reject'
      and r.effective_rejected_at is not null and m.sender_type='customer'
      and m.inbound_time_status in ('valid','absent')
      and m.inbound_occurred_at>r.effective_rejected_at;
  if occurred is null or exists (
    select from incoming_cycle_consumptions
      where account_id=p_account and predecessor_id=p_previous
  ) or exists (
    select from incoming_analyses
      where account_id=p_account and conversation_id=p_chat and cycle>=p_cycle
  ) then raise check_violation; end if;
  return occurred;
end $$;
revoke all on function public.assert_incoming_successor(uuid,uuid,integer,uuid,uuid) from public,anon,authenticated;

create function public.guard_incoming_cycle() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then
    if exists (select from accounts where id=old.account_id) then raise check_violation; end if;
    return old;
  elsif tg_op='INSERT' then
    if new.predates_cycle_tracking then raise check_violation; end if;
    if not exists (select from conversations where account_id=new.account_id and id=new.conversation_id)
       or (new.live_conversation_id is not null and new.live_conversation_id<>new.conversation_id)
    then raise foreign_key_violation; end if;
    new.live_conversation_id:=new.conversation_id;
    if new.cycle>1 then
      perform assert_incoming_successor(new.account_id,new.conversation_id,new.cycle,
        new.predecessor_id,new.origin_message_id);
      if not exists(select from messages where id=new.origin_message_id
          and conversation_id=new.conversation_id and inbound_channel=new.origin_channel)
      then raise check_violation; end if;
    end if;
  else
    if (new.predecessor_id,new.predates_cycle_tracking,new.origin_channel,new.origin_message_id)
        is distinct from (old.predecessor_id,old.predates_cycle_tracking,old.origin_channel,old.origin_message_id)
      -- A prova da pendência pertence exclusivamente ao ciclo que a criou.
      or (new.cycle>1 and (new.origin_pending_id,new.origin_contact_id)
          is distinct from (old.origin_pending_id,old.origin_contact_id))
      or (new.live_conversation_id is distinct from old.live_conversation_id
          and (new.live_conversation_id is not null or exists (
            select from conversations where account_id=old.account_id and id=old.live_conversation_id
          ))) then raise check_violation; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_incoming_cycle() from public,anon,authenticated;
create trigger guard_incoming_cycle before insert or update or delete on public.incoming_analyses
  for each row execute function public.guard_incoming_cycle();

-- A inserção privilegiada da pendência também não pode atribuir a
-- origem a um sucessor. A FK composta continua validando conta/identidade.
create function public.guard_pending_cycle_origin() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if exists(select from incoming_analyses where account_id=new.account_id
      and id=new.origin_analysis_id and cycle>1) then raise check_violation; end if;
  return new;
end $$;
revoke all on function public.guard_pending_cycle_origin() from public,anon,authenticated;
create trigger guard_pending_cycle_origin before insert on public.incoming_pending_contacts
  for each row execute function public.guard_pending_cycle_origin();

create function public.guard_incoming_consumption() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then
    if exists (select from accounts where id=old.account_id) then raise check_violation; end if;
    return old;
  elsif tg_op='UPDATE' then raise check_violation; end if;
  if new.occurred_at is distinct from assert_incoming_successor(new.account_id,new.conversation_id,
      new.cycle,new.predecessor_id,new.origin_message_id)
    or not exists(select from deals d join pipeline_stages s on s.id=d.stage_id and s.pipeline_id=d.pipeline_id
      where d.account_id=new.account_id and d.id=new.normal_deal_id and d.conversation_id=new.conversation_id
        and d.inbound_message_id=new.origin_message_id and d.status='open' and s.kind='normal')
    then raise check_violation; end if;
  return new;
end $$;
revoke all on function public.guard_incoming_consumption() from public,anon,authenticated;
create trigger guard_incoming_consumption before insert or update or delete on public.incoming_cycle_consumptions
  for each row execute function public.guard_incoming_consumption();

-- D7/D8: uma nova análise não muda a origem da pendência. A liberação
-- usa apenas a cadeia comprovada de predecessores e a prova da 097.
create function public.release_incoming_origin(p_account uuid,p_analysis uuid,p_person uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  proof incoming_analyses%rowtype;
  legacy boolean;
begin
  with recursive lineage as (
    select a.* from incoming_analyses a where a.account_id=p_account and a.id=p_analysis
    union all
    select a.* from incoming_analyses a join lineage n
      on a.account_id=n.account_id and a.id=n.predecessor_id
  )
  select * into proof from lineage where origin_pending_id is not null limit 1;
  if found then
    delete from incoming_pending_contacts where account_id=p_account and id=proof.origin_pending_id
      and origin_analysis_id=proof.id and contact_id=proof.origin_contact_id
      and contact_id=p_person;
    if not found then raise sqlstate 'PT409'; end if;
  else
    with recursive lineage as (
      select a.* from incoming_analyses a where a.account_id=p_account and a.id=p_analysis
      union all
      select a.* from incoming_analyses a join lineage n
        on a.account_id=n.account_id and a.id=n.predecessor_id
    )
    select coalesce(bool_or(predates_origin_tracking),false) into legacy from lineage;
    if exists(select from incoming_pending_contacts where account_id=p_account
      and (contact_id=p_person or origin_analysis_id=p_analysis
        or (legacy and origin_analysis_id is null))) then raise sqlstate 'PT409'; end if;
  end if;
end $$;
revoke all on function public.release_incoming_origin(uuid,uuid,uuid) from public,anon,authenticated;

-- Manter D8: sem conversa operacional ou prova íntegra, nenhum aceite
-- libera uma identidade. O vínculo deve respeitar a mesma prova quando
-- ela existe ou quando o ingresso é um sucessor.
create or replace function public.release_incoming_contact() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  origin uuid;
  person uuid;
begin
  if tg_table_name='incoming_decisions' then
    select a.id,d.contact_id into origin,person from incoming_analyses a join deals d
      on d.account_id=a.account_id and d.id=a.provisional_deal_id
      where a.account_id=new.account_id and d.id=new.deal_id
        and a.origin_message_id=d.inbound_message_id and a.live_conversation_id=d.conversation_id
      for update of a;
    if not found then raise sqlstate 'PT409'; end if;
    perform release_incoming_origin(new.account_id,origin,person);
  elsif new.cycle>1 or new.origin_pending_id is not null then
    perform release_incoming_origin(new.account_id,new.id,new.released_contact_id);
  else
    delete from incoming_pending_contacts where account_id=new.account_id and contact_id=new.released_contact_id;
  end if;
  return new;
end $$;

-- RF-KOM-002d: o mesmo modelo e os quatro destinos comerciais da 094.
create or replace function public.resolve_first_inbound_deal() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chat conversations%rowtype;
  person contacts%rowtype;
  tenant accounts%rowtype;
  funnel uuid;
  entry uuid;
  existing uuid[];
  created_deal deals%rowtype;
  previous incoming_analyses%rowtype;
  effective_at timestamptz;
  next_cycle integer := 1;
begin
  -- A 098 já ordenou esta mensagem contra a decisão. Classificação
  -- inválida não consome nem sequer o primeiro ingresso.
  if new.inbound_time_status='invalid' then return new; end if;
  select * into strict chat from conversations where id=new.conversation_id;
  select * into previous from incoming_analyses where account_id=chat.account_id and conversation_id=chat.id
    order by cycle desc limit 1;
  if previous.id is null then
    update conversations set lead_inbound_at=coalesce(new.created_at,clock_timestamp())
      where id=chat.id and lead_inbound_at is null returning * into chat;
    if not found then return new; end if;
  else
    -- Nunca usar decided_at legado: ausência de prova não reabre ciclo.
    select effective_rejected_at into effective_at from incoming_decisions
      where account_id=chat.account_id and deal_id=previous.rejected_deal_id and action='reject';
    if previous.live_conversation_id is distinct from chat.id or effective_at is null
      or new.inbound_time_status not in ('valid','absent')
      or new.inbound_occurred_at is null or new.inbound_occurred_at<=effective_at
      or exists(select from incoming_cycle_consumptions where account_id=chat.account_id
        and predecessor_id=previous.id) then return new; end if;
    next_cycle:=previous.cycle+1;
  end if;

  select * into strict person from contacts
    where id=chat.contact_id and account_id=chat.account_id for no key update;
  select * into strict tenant from accounts where id=chat.account_id;
  if not (tenant.plan_status='active'
    or (tenant.plan_status='trialing' and coalesce(tenant.trial_ends_at>now(),false))
    or (tenant.plan_status='past_due' and
        (tenant.past_due_since is null or tenant.past_due_since>now()-interval '7 days')))
    then return new;
  end if;

  select array_agg(id) into existing from deals
    where account_id=chat.account_id and contact_id=chat.contact_id and status='open';
  if existing is not null then
    -- Nunca escolher arbitrariamente entre negócios nem substituir vínculo.
    if cardinality(existing)=1 then
      -- D4: não filtrar a etapa nem a ativação da Entrada.
      perform 1 from deals where account_id=chat.account_id and id=existing[1]
        and contact_id=chat.contact_id and status='open' for update;
      if not found then raise serialization_failure; end if;
      insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,target_deal_id,cycle,predecessor_id)
        values(chat.account_id,chat.id,new.inbound_channel,new.id,true,existing[1],next_cycle,previous.id);
      update deals set conversation_id=chat.id
        where id=existing[1] and account_id=chat.account_id and contact_id=chat.contact_id
          and status='open' and conversation_id is null;
    else
      insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,multiple_open,cycle,predecessor_id)
        values(chat.account_id,chat.id,new.inbound_channel,new.id,true,true,next_cycle,previous.id);
    end if;
    return new;
  end if;

  case new.inbound_channel
    when 'whatsapp' then
      select incoming_pipeline_id into funnel from whatsapp_config where account_id=chat.account_id;
    when 'instagram' then
      select incoming_pipeline_id into funnel from instagram_config where account_id=chat.account_id;
    when 'webchat' then
      select s.incoming_pipeline_id into funnel from webchat_sessions w
        join site_channels s on s.account_id=w.account_id and s.id=w.site_channel_id
        where w.account_id=chat.account_id and w.conversation_id=chat.id and w.contact_id=person.id
          and split_part(new.message_id,'_',2)=w.id::text;
  end case;
  if funnel is null then funnel := ensure_first_pipeline(chat.account_id); end if;
  select s.id into strict entry from pipeline_stages s join pipelines p on p.id=s.pipeline_id
    where p.account_id=chat.account_id and p.id=funnel and s.kind='incoming';
  insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,conversation_id,
                    title,currency,inbound_channel,inbound_message_id,status)
    values(chat.account_id,tenant.owner_user_id,funnel,entry,person.id,chat.id,
           coalesce(nullif(trim(person.name),''),nullif(person.phone,''),new.inbound_channel),
           tenant.default_currency,new.inbound_channel,new.id,'open') returning * into created_deal;
  insert into incoming_automatic_deals(account_id,origin_message_id,deal_id,conversation_id,contact_id)
    values(chat.account_id,new.id,created_deal.id,chat.id,person.id);
  -- A 091 pode ter encaminhado o negócio diretamente à primeira etapa normal.
  if created_deal.stage_id=entry then
    insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,provisional_deal_id,cycle,predecessor_id)
      values(chat.account_id,chat.id,new.inbound_channel,new.id,false,created_deal.id,next_cycle,previous.id);
  elsif previous.id is not null then
    insert into incoming_cycle_consumptions(account_id,conversation_id,cycle,predecessor_id,
      origin_message_id,normal_deal_id,occurred_at)
      values(chat.account_id,chat.id,next_cycle,previous.id,new.id,created_deal.id,new.inbound_occurred_at);
    perform release_incoming_origin(chat.account_id,previous.id,person.id);
  end if;
  return new;
end $$;
revoke all on function public.resolve_first_inbound_deal() from public,anon,authenticated;

-- A mesma ordenação de recusa/ingestão protege o vínculo definitivo.
create or replace function public.link_incoming(p_account uuid,p_chat uuid,p_analysis uuid,p_deal uuid,
  p_version integer,p_source uuid,p_destination uuid,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  a incoming_analyses%rowtype;
  dest deals%rowtype;
  source_id uuid;
  old_id uuid;
  latest integer;
  locked_contacts integer;
  conflict constant jsonb := '{"status":409}';
begin
  if not is_account_member(p_account,'agent') or not exists (
    select from accounts where id=p_account and (plan_status='active'
      or (plan_status='trialing' and trial_ends_at>now())
      or (plan_status='past_due' and (past_due_since is null or past_due_since>now()-interval '7 days')))
  ) then raise insufficient_privilege; end if;

  -- Validar a associação antes de tentar obter os bloqueios. Manter a
  -- hierarquia contato (ordem estável), fluxo, negócio/análise, e decisão.
  -- Um vínculo sem essa ordem pode circular entre ingestão e recusa.
  select provisional_deal_id into old_id from incoming_analyses
    where account_id=p_account and conversation_id=p_chat and id=p_analysis;
  if not found then return jsonb_build_object('status',404); end if;
  if p_source is null or p_destination is null then return conflict; end if;
  perform 1 from contacts where account_id=p_account and id in (p_source,p_destination)
    order by id for share;
  get diagnostics locked_contacts = row_count;
  if locked_contacts<>(case when p_source=p_destination then 1 else 2 end) then return conflict; end if;
  perform lock_incoming_flow(p_account,p_chat);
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
      and d.contact_id=p_destination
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
-- A liberação por gatilho pode rejeitar uma origem não comprovada.
-- O subbloco transacional reverte decisão, provisório e vínculo.
exception when sqlstate 'PT409' then
  return conflict;
end $$;
