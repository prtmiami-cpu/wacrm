-- RF-KOM-001a. Cada ciclo registra o ingresso separadamente do negócio.
-- Não inferir análises retroativas de conversas já processadas.
create unique index conversations_analysis_pair on public.conversations(account_id,id);
create unique index deals_analysis_pair on public.deals(account_id,id);
create table public.incoming_analyses (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null,
  cycle integer not null default 1 check (cycle > 0),
  origin_channel text not null check (origin_channel in ('whatsapp','instagram','webchat')),
  origin_message_id uuid not null,
  provisional_deal_id uuid,
  duplicate boolean not null,
  target_deal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,id),
  unique(account_id,origin_message_id),
  unique(account_id,conversation_id,cycle),
  foreign key(account_id,conversation_id) references public.conversations(account_id,id) on delete cascade,
  foreign key(account_id,provisional_deal_id) references public.deals(account_id,id)
    on delete set null (provisional_deal_id),
  constraint analysis_target foreign key(account_id,target_deal_id) references public.deals(account_id,id)
    on delete set null (target_deal_id)
);
create index analyses_chat on public.incoming_analyses(conversation_id,cycle desc);
create index analyses_provisional on public.incoming_analyses(account_id,provisional_deal_id);
create index analyses_target on public.incoming_analyses(account_id,target_deal_id);
alter table public.incoming_analyses enable row level security;
revoke all on public.incoming_analyses from public,anon,authenticated;
grant select on public.incoming_analyses to authenticated;
grant all on public.incoming_analyses to service_role;
create policy analyses_read on public.incoming_analyses for select to authenticated
  using (is_account_member(account_id));

-- Mesmo gatilho da 089, sob os bloqueios da conversa e do contato.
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

-- Preservar a conta de origem no resgate de convite.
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
