-- RF-KOM-001c. Um destino único removido também deixa target_deal_id nulo.
-- Distinguir explicitamente a multiplicidade constatada no ingresso.
alter table public.incoming_analyses
  add column multiple_open boolean not null default false,
  add constraint multiple_requires_duplicate check (not multiple_open or duplicate);

-- A análise já identifica a conta, a conversa e o ciclo. A última versão
-- é a escolha pendente. Exclusão do negócio limpa só a referência ativa.
create table public.incoming_selections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  analysis_id uuid not null,
  version integer not null check (version > 0),
  original_deal_id uuid not null,
  live_deal_id uuid,
  selected_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  unique(account_id,id),
  unique(account_id,analysis_id,version),
  check (live_deal_id is null or live_deal_id=original_deal_id),
  foreign key(account_id,analysis_id) references public.incoming_analyses(account_id,id) on delete cascade,
  foreign key(account_id,live_deal_id) references public.deals(account_id,id)
    on delete set null (live_deal_id)
);
create index selections_live on public.incoming_selections(account_id,live_deal_id);
alter table public.incoming_selections enable row level security;
revoke all on public.incoming_selections from public,anon,authenticated;
grant select on public.incoming_selections to authenticated,service_role;
create policy selections_read on public.incoming_selections for select to authenticated
  using (is_account_member(account_id));

-- A FK obrigatória com incoming_analyses mantém a proteção da RPC de
-- convite da 092: nenhuma conta pode ter uma seleção sem ter uma análise.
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
begin
  -- UPDATE condicional: a segunda entrega aguarda a primeira e reavalia
  -- a condição. A marca reverte junto com a mensagem se a criação falhar.
  update conversations set lead_inbound_at=coalesce(new.created_at,now())
    where id=new.conversation_id and lead_inbound_at is null returning * into chat;
  if not found then return new; end if;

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
      insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,target_deal_id)
        values(chat.account_id,chat.id,new.inbound_channel,new.id,true,existing[1]);
      update deals set conversation_id=chat.id
        where id=existing[1] and account_id=chat.account_id and contact_id=chat.contact_id
          and status='open' and conversation_id is null;
    else
      insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,multiple_open)
        values(chat.account_id,chat.id,new.inbound_channel,new.id,true,true);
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
  -- A 091 pode ter encaminhado o negócio diretamente à primeira etapa normal.
  if created_deal.stage_id=entry then
    insert into incoming_analyses(account_id,conversation_id,origin_channel,origin_message_id,duplicate,provisional_deal_id)
      values(chat.account_id,chat.id,new.inbound_channel,new.id,false,created_deal.id);
  end if;
  return new;
end $$;
revoke all on function public.resolve_first_inbound_deal() from public,anon,authenticated;

-- Ler a versão e a lista atual no mesmo snapshot, sob RLS.
create function public.incoming_candidates(p_analysis uuid) returns jsonb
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
  where i.id=p_analysis and i.multiple_open and i.target_deal_id is null
    and not exists (select from incoming_analyses n where n.account_id=i.account_id
      and n.conversation_id=i.conversation_id and n.cycle>i.cycle)
$$;

-- PostgREST traduz PT409 para HTTP 409. O cliente não fornece conta,
-- autor ou data. Bloquear a análise antes de comparar a versão observada.
create function public.select_incoming_candidate(p_analysis uuid,p_deal uuid,p_version integer)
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
  if not item.multiple_open or item.target_deal_id is not null or exists (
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

-- Proteger também o histórico de escolhas na troca de conta por convite.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM incoming_analyses WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM incoming_selections WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM incoming_decisions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tasks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deal_stage_events WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM instagram_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM site_channels WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webchat_sessions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM form_submissions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM team_messages WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM billing_events WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_domains WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_assets WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_permissions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_campaigns WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_deliveries WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_events WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM mkt_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM accounts WHERE id = v_old_account_id AND asaas_subscription_id IS NOT NULL
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
