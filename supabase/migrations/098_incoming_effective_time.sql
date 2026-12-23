-- RF-KOM-002d D13/D14/D19/D20. Não atribuir confiança a horários legados.
alter table public.messages
  add column inbound_time_status text not null default 'legacy',
  add column inbound_time_source text,
  add column inbound_occurred_at timestamptz,
  add constraint inbound_time_classification check (
    (inbound_time_status='legacy' and inbound_time_source is null and inbound_occurred_at is null)
    or (inbound_time_status='valid' and inbound_time_source is not distinct from 'provider'
        and inbound_occurred_at is not null and isfinite(inbound_occurred_at))
    or (inbound_time_status='absent' and inbound_time_source is not distinct from 'server'
        and inbound_occurred_at is not null and isfinite(inbound_occurred_at))
    or (inbound_time_status='invalid' and inbound_time_source is not null
        and inbound_time_source in ('provider','server') and inbound_occurred_at is null)
  );

-- A classificação produzida pelos adaptadores não pode ser alterada
-- por edições de status/conteúdo nem fabricada pelo cliente autenticado.
create function public.guard_inbound_time() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if tg_op='UPDATE' then
    if (new.inbound_time_status,new.inbound_time_source,new.inbound_occurred_at)
       is distinct from (old.inbound_time_status,old.inbound_time_source,old.inbound_occurred_at)
    then raise check_violation; end if;
  elsif current_user in ('anon','authenticated') and new.inbound_time_status<>'legacy' then
    raise insufficient_privilege;
  end if;
  return new;
end $$;
revoke all on function public.guard_inbound_time() from public,anon,authenticated;
create trigger guard_inbound_time before insert or update on public.messages
  for each row execute function public.guard_inbound_time();

-- Dados anteriores continuam recuperáveis, mas o antigo decided_at (now)
-- não demonstra o instante efetivo de uma decisão de recusa.
alter table public.incoming_decisions
  add column effective_rejected_at timestamptz,
  add constraint effective_rejection_time check (
    effective_rejected_at is null or
    (action='reject' and isfinite(effective_rejected_at) and effective_rejected_at=decided_at));

-- Não depende de track_commit_timestamp ou de gatilhos diferidos.
create function public.lock_incoming_flow(p_account uuid,p_conversation uuid) returns void
language sql volatile security invoker set search_path=public,pg_temp as $$
  select pg_advisory_xact_lock(hashtextextended(p_account::text||':'||p_conversation::text, 2098))
$$;
revoke all on function public.lock_incoming_flow(uuid,uuid) from public,anon,authenticated;

-- Ordem: contato (já bloqueado na RPC da 097), fluxo, análise/negócio.
-- As inserções diretas têm a mesma ordenação da RPC e não esperam depois
-- de criar a mensagem, inclusive quando há uma recusa concorrente.
create function public.serialize_incoming_message() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  chat conversations%rowtype;
begin
  select * into strict chat from conversations where id=new.conversation_id;
  perform 1 from contacts where account_id=chat.account_id and id=chat.contact_id for no key update;
  perform lock_incoming_flow(chat.account_id,chat.id);
  return new;
end $$;
revoke all on function public.serialize_incoming_message() from public,anon,authenticated;
create trigger serialize_incoming_message before insert on public.messages
  for each row when (new.sender_type='customer' and new.inbound_channel is not null)
  execute function public.serialize_incoming_message();

-- Mesmo contrato e prova de origem da 097, acrescentando a classificação
-- temporal produzida pelo adaptador. Para inválido, created_at registra
-- recepção do servidor: a origem permanece inválida e occurred_at nulo.
create or replace function public.ingest_chat_message(p_account uuid,p_owner uuid,p_identity jsonb,p_message jsonb)
returns jsonb language plpgsql security invoker set search_path = public,pg_temp as $$
declare
  person contacts%rowtype;
  chat conversations%rowtype;
  visitor webchat_sessions%rowtype;
  msg messages%rowtype;
  source text := p_message->>'inbound_channel';
  known uuid := (p_identity->>'id')::uuid;
  phone_key text := regexp_replace(p_identity->>'phone','\D','','g');
  new_person boolean := false;
  new_chat boolean := false;
  saved uuid;
  origin uuid;
  pending uuid;
begin
  msg := jsonb_populate_record(null::messages,p_message);
  if msg.inbound_time_status='invalid' and (msg.created_at is null or not isfinite(msg.created_at))
    then raise invalid_parameter_value; end if;
  if source is null or source not in ('whatsapp','instagram','webchat') or nullif(msg.message_id,'') is null
    then raise invalid_parameter_value; end if;
  if source='webchat' then
    select * into strict visitor from webchat_sessions where account_id=p_account
      and id=(p_identity->>'session_id')::uuid and site_channel_id=(p_identity->>'site_id')::uuid
      and id::text=split_part(msg.message_id,'_',2) for update;
    known := visitor.contact_id;
  end if;
  if known is not null then
    select * into strict person from contacts where account_id=p_account and id=known for no key update;
  elsif source='instagram' then
    if nullif(p_identity->>'instagram_user_id','') is null then raise invalid_parameter_value; end if;
    select * into person from contacts where account_id=p_account
      and instagram_user_id=p_identity->>'instagram_user_id' for no key update;
  elsif source='whatsapp' then
    if coalesce(phone_key,'')='' and nullif(p_identity->>'wa_user_id','') is null then raise invalid_parameter_value; end if;
    select * into person from contacts where account_id=p_account and
      (wa_user_id=p_identity->>'wa_user_id' or (phone_key<>'' and phone_normalized=phone_key))
      order by (wa_user_id=p_identity->>'wa_user_id') desc nulls last limit 1 for no key update;
  end if;

  if person.id is null then
    insert into contacts(account_id,user_id,name,email,phone,wa_user_id,wa_parent_user_id,wa_username,
                         instagram_user_id,instagram_username)
      values(p_account,p_owner,coalesce(visitor.visitor_name,p_identity->>'name'),visitor.visitor_email,
        coalesce(p_identity->>'phone',''),p_identity->>'wa_user_id',p_identity->>'wa_parent_user_id',
        p_identity->>'wa_username',p_identity->>'instagram_user_id',p_identity->>'instagram_username')
      on conflict do nothing returning * into person;
    new_person := found;
    if not new_person then
      -- Uma entrega simultânea venceu pelo índice único da identidade.
      select * into strict person from contacts where account_id=p_account and
        ((source='instagram' and instagram_user_id=p_identity->>'instagram_user_id') or
         (source='whatsapp' and (wa_user_id=p_identity->>'wa_user_id' or (phone_key<>'' and phone_normalized=phone_key))))
        order by (wa_user_id=p_identity->>'wa_user_id') desc nulls last limit 1 for no key update;
    end if;
  elsif source='whatsapp' and p_identity->'patch' is not null and p_identity->'patch'<>'null'::jsonb then
    begin
      update contacts set
        name=coalesce(p_identity#>>'{patch,name}',name),
        phone=case when phone_normalized='' then coalesce(p_identity#>>'{patch,phone}',phone) else phone end,
        wa_user_id=coalesce(wa_user_id,p_identity#>>'{patch,wa_user_id}'),
        wa_parent_user_id=coalesce(p_identity#>>'{patch,wa_parent_user_id}',wa_parent_user_id),
        wa_username=coalesce(p_identity#>>'{patch,wa_username}',wa_username), updated_at=now()
        where account_id=p_account and id=person.id;
    exception when unique_violation then null; -- outra identidade já detém a chave
    end;
  end if;

  select * into chat from conversations where account_id=p_account and contact_id=person.id;
  if chat.id is null then
    insert into conversations(account_id,user_id,contact_id,channel)
      values(p_account,p_owner,person.id,source) on conflict do nothing returning * into chat;
    new_chat := found;
    if not new_chat then
      select * into strict chat from conversations where account_id=p_account and contact_id=person.id;
    end if;
  end if;
  if source='webchat' and visitor.contact_id is null then
    update webchat_sessions set contact_id=person.id,conversation_id=chat.id,visitor_name=null,visitor_email=null
      where account_id=p_account and id=visitor.id;
  end if;
  insert into messages(conversation_id,sender_type,inbound_channel,content_type,content_text,media_url,
    media_type,message_id,status,created_at,reply_to_message_id,interactive_reply_id,error_code,error_title,error_details,
    inbound_time_status,inbound_time_source,inbound_occurred_at)
    values(chat.id,'customer',source,msg.content_type,msg.content_text,msg.media_url,msg.media_type,
      msg.message_id,'delivered',
      case when msg.inbound_time_status in ('valid','absent') then msg.inbound_occurred_at
        else coalesce(msg.created_at,clock_timestamp()) end,
      (select id from messages where conversation_id=chat.id and message_id=p_message->>'parent_id'),
      msg.interactive_reply_id,msg.error_code,msg.error_title,msg.error_details,
      coalesce(msg.inbound_time_status,'legacy'),msg.inbound_time_source,msg.inbound_occurred_at)
    on conflict(conversation_id,message_id) do nothing returning id into saved;
  -- A 094 só cria provisório se a 091 manteve o negócio na Entrada.
  -- Usar o resultado do INSERT desta transação, nunca datas ou mensagens antigas.
  if new_person and saved is not null then
    select id into origin from incoming_analyses
      where account_id=p_account and conversation_id=chat.id
        and origin_message_id=saved and provisional_deal_id is not null;
    if found then
      insert into incoming_pending_contacts(account_id,contact_id,origin_analysis_id)
        values(p_account,person.id,origin) returning id into pending;
      update incoming_analyses set origin_pending_id=pending,origin_contact_id=person.id
        where account_id=p_account and id=origin;
      if not found then raise check_violation; end if;
    end if;
  end if;
  return jsonb_build_object('contact',jsonb_build_object('id',person.id,'referral_source',person.referral_source),
    'contact_created',new_person,'conversation',to_jsonb(chat),'conversation_created',new_chat,'message_id',saved);
end $$;
revoke all on function public.ingest_chat_message(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_chat_message(uuid,uuid,jsonb,jsonb) to service_role;


create or replace function public.decide_incoming(p_account uuid,p_deal uuid,p_action text)
returns jsonb language plpgsql security definer set search_path = public,pg_temp as $$
declare
  item deals%rowtype;
  target uuid;
  flow uuid;
  effective_at timestamptz;
begin
  if not is_account_member(p_account,'agent') or not exists (
    select from accounts where id=p_account and (plan_status='active'
      or (plan_status='trialing' and trial_ends_at>now())
      or (plan_status='past_due' and (past_due_since is null or past_due_since>now()-interval '7 days')))
  ) then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('accept','reject') then
    return jsonb_build_object('status',422);
  end if;

  -- A decisão e a ingestão são ordenadas pelo mesmo bloqueio da conversa.
  -- Ler primeiro a identidade, bloquear, e revalidá-la antes da alteração.
  select conversation_id into flow from deals where id=p_deal and account_id=p_account;
  if flow is not null then perform lock_incoming_flow(p_account,flow); end if;

  -- A segunda decisão espera inclusive se a primeira excluir o cartão.
  select * into item from deals where id=p_deal and account_id=p_account for update;
  if exists(select from incoming_decisions where account_id=p_account and deal_id=p_deal) then
    return jsonb_build_object('status',409);
  end if;
  if item.id is null then return jsonb_build_object('status',404); end if;
  if item.conversation_id is distinct from flow then return jsonb_build_object('status',409); end if;
  if item.status is distinct from 'open' or not exists (
    select from pipeline_stages s join pipelines p on p.id=s.pipeline_id
      where s.id=item.stage_id and p.id=item.pipeline_id and p.account_id=p_account and s.kind='incoming'
  ) then return jsonb_build_object('status',409); end if;

  if p_action='accept' then
    select id into target from pipeline_stages where pipeline_id=item.pipeline_id and kind='normal'
      order by position,id limit 1 for share;
    if not found then return jsonb_build_object('status',409); end if;
    update deals set stage_id=target where account_id=p_account and id=p_deal returning * into item;
  end if;
  effective_at := clock_timestamp();
  insert into incoming_decisions(account_id,deal_id,action,decided_at,effective_rejected_at)
    values(p_account,p_deal,p_action,effective_at,
      case when p_action='reject' then effective_at else null end);
  if p_action='reject' then
    update incoming_analyses set rejected_deal_id=p_deal,updated_at=now()
      where account_id=p_account and provisional_deal_id=p_deal;
    delete from deals where account_id=p_account and id=p_deal;
    return jsonb_build_object('status',204);
  end if;
  return jsonb_build_object('status',200,'deal',to_jsonb(item));
-- O bloco PL/pgSQL reverte também a etapa, eventos e decisão antes do retorno.
exception when sqlstate 'PT409' then
  return jsonb_build_object('status',409);
end $$;
