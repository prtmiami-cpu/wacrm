-- RF-KOM-002c / D8. Somente ingressos novos têm prova de origem.
-- A exclusão em cascata da análise não pode apagar a pendência da lista.
alter table public.incoming_pending_contacts
  add column origin_analysis_id uuid,
  add unique(account_id,origin_analysis_id),
  add foreign key(account_id,origin_analysis_id)
    references public.incoming_analyses(account_id,id)
    on delete set null (origin_analysis_id);

-- Guardar os IDs históricos mesmo após a liberação. Distingue uma pendência
-- perdida de um contato preexistente que nunca precisou de liberação.
alter table public.incoming_analyses
  add column predates_origin_tracking boolean not null default true,
  add column origin_pending_id uuid,
  add column origin_contact_id uuid,
  add check ((origin_pending_id is null) = (origin_contact_id is null)),
  add unique(account_id,origin_pending_id);

alter table public.incoming_analyses alter column predates_origin_tracking set default false;

create function public.guard_pending_origin() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if tg_table_name='incoming_pending_contacts' then
    if (new.id,new.account_id,new.contact_id) is distinct from (old.id,old.account_id,old.contact_id)
       or (new.origin_analysis_id is distinct from old.origin_analysis_id and
           (new.origin_analysis_id is not null or exists (
             select from incoming_analyses where account_id=old.account_id and id=old.origin_analysis_id
           ))) then raise check_violation; end if;
  elsif tg_op='INSERT' then
    if new.predates_origin_tracking or new.origin_pending_id is not null or new.origin_contact_id is not null then
      raise check_violation;
    end if;
  elsif old.predates_origin_tracking or new.predates_origin_tracking or old.origin_pending_id is not null or not exists (
    select from incoming_pending_contacts p join deals d
      on d.account_id=p.account_id and d.contact_id=p.contact_id
    where p.account_id=new.account_id and p.id=new.origin_pending_id and p.origin_analysis_id=new.id
      and p.contact_id=new.origin_contact_id
      and d.id=new.provisional_deal_id and d.inbound_message_id=new.origin_message_id
      and d.conversation_id=new.conversation_id
  ) then raise check_violation; end if;
  return new;
end $$;
revoke all on function public.guard_pending_origin() from public,anon,authenticated;
create trigger freeze_pending_origin before update on public.incoming_pending_contacts
  for each row execute function public.guard_pending_origin();
create trigger check_initial_origin before insert on public.incoming_analyses
  for each row execute function public.guard_pending_origin();
create trigger freeze_analysis_origin before update on public.incoming_analyses
  for each row when ((old.origin_pending_id,old.origin_contact_id,old.predates_origin_tracking)
    is distinct from (new.origin_pending_id,new.origin_contact_id,new.predates_origin_tracking))
  execute function public.guard_pending_origin();

-- Mesma ingestão da 096. Gravar a prova exata ao criar a pendência.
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
    media_type,message_id,status,created_at,reply_to_message_id,interactive_reply_id,error_code,error_title,error_details)
    values(chat.id,'customer',source,msg.content_type,msg.content_text,msg.media_url,msg.media_type,
      msg.message_id,'delivered',coalesce(msg.created_at,now()),
      (select id from messages where conversation_id=chat.id and message_id=p_message->>'parent_id'),
      msg.interactive_reply_id,msg.error_code,msg.error_title,msg.error_details)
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

-- O aceite da 093 já detém o bloqueio do negócio. A referência ativa
-- da análise é protegida por guard_incoming_rejection. Nunca consultar
-- conversations.contact_id para decidir a identidade a liberar.
create or replace function public.release_incoming_contact() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  origin uuid;
  pending uuid;
  person uuid;
  original uuid;
  legacy boolean;
begin
  if tg_table_name='incoming_decisions' then
    select a.id,a.origin_pending_id,d.contact_id,a.origin_contact_id,a.predates_origin_tracking
      into origin,pending,person,original,legacy
      from incoming_analyses a join deals d
        on d.account_id=a.account_id and d.id=a.provisional_deal_id
      where a.account_id=new.account_id and d.id=new.deal_id
        and a.origin_message_id=d.inbound_message_id and a.conversation_id=d.conversation_id
      for update of a;
    if not found then raise sqlstate 'PT409'; end if;
    if pending is null then
      -- Na 096 até o contato do negócio podia mudar. Sem prova, nenhuma
      -- análise antiga pode descartar a pendência órfã da mesma conta.
      if exists (select from incoming_pending_contacts where account_id=new.account_id
                 and (contact_id=person or origin_analysis_id=origin
                      or (legacy and origin_analysis_id is null))) then
        raise sqlstate 'PT409';
      end if;
    else
      delete from incoming_pending_contacts
        where account_id=new.account_id and id=pending
          and origin_analysis_id=origin and contact_id=original and original=person;
      if not found then raise sqlstate 'PT409'; end if;
    end if;
  else
    -- Vínculo definitivo da 095, sem alteração.
    delete from incoming_pending_contacts
      where account_id=new.account_id and contact_id=new.released_contact_id;
  end if;
  return new;
end $$;
revoke all on function public.release_incoming_contact() from public,anon,authenticated;

-- Preservar o contrato JSON da RPC e da rota HTTP.
create or replace function public.decide_incoming(p_account uuid,p_deal uuid,p_action text)
returns jsonb language plpgsql security definer set search_path = public,pg_temp as $$
declare
  item deals%rowtype;
  target uuid;
begin
  if not is_account_member(p_account,'agent') or not exists (
    select from accounts where id=p_account and (plan_status='active'
      or (plan_status='trialing' and trial_ends_at>now())
      or (plan_status='past_due' and (past_due_since is null or past_due_since>now()-interval '7 days')))
  ) then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('accept','reject') then
    return jsonb_build_object('status',422);
  end if;

  -- A segunda decisão espera inclusive se a primeira excluir o cartão.
  select * into item from deals where id=p_deal and account_id=p_account for update;
  if exists(select from incoming_decisions where account_id=p_account and deal_id=p_deal) then
    return jsonb_build_object('status',409);
  end if;
  if item.id is null then return jsonb_build_object('status',404); end if;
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
  insert into incoming_decisions(account_id,deal_id,action) values(p_account,p_deal,p_action);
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
