-- RF-KOM-002c / D7. Sem carga retroativa. A ausência de pendência mantém
-- visíveis tanto os cadastros anteriores quanto os já liberados.
create table public.incoming_pending_contacts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  contact_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,id),
  unique(account_id,contact_id),
  foreign key(account_id,contact_id) references public.contacts(account_id,id) on delete cascade
);
alter table public.incoming_pending_contacts enable row level security;
revoke all on public.incoming_pending_contacts from public,anon,authenticated;
grant select on public.incoming_pending_contacts to authenticated;
grant all on public.incoming_pending_contacts to service_role;
create policy pending_contacts_read on public.incoming_pending_contacts
  for select to authenticated using (is_account_member(account_id));

-- Projeção exclusiva da lista. O Inbox continua consultando contacts sob RLS.
create view public.visible_contacts with (security_invoker=true) as
  select c.* from public.contacts c
  where not exists (
    select from public.incoming_pending_contacts p
    where p.account_id=c.account_id and p.contact_id=c.id
  );
revoke all on public.visible_contacts from public,anon,authenticated;
grant select on public.visible_contacts to authenticated,service_role;

-- Mesma RPC e permissões da 090. A confirmação ocorre junto com a mensagem.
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
  if new_person and saved is not null and exists (
    select from incoming_analyses where account_id=p_account and conversation_id=chat.id
      and origin_message_id=saved and provisional_deal_id is not null
  ) then
    insert into incoming_pending_contacts(account_id,contact_id) values(p_account,person.id);
  end if;
  return jsonb_build_object('contact',jsonb_build_object('id',person.id,'referral_source',person.referral_source),
    'contact_created',new_person,'conversation',to_jsonb(chat),'conversation_created',new_chat,'message_id',saved);
end $$;
revoke all on function public.ingest_chat_message(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_chat_message(uuid,uuid,jsonb,jsonb) to service_role;

-- A decisão da 093 e o vínculo da 095 são gravados por RPCs protegidas.
-- Remover somente a pendência da origem. A liberação independe da
-- sobrevivência do destino e não é revertida por análises posteriores.
create function public.release_incoming_contact() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if tg_table_name='incoming_decisions' then
    delete from incoming_pending_contacts p using incoming_analyses a, conversations c
      where a.account_id=new.account_id and a.provisional_deal_id=new.deal_id
        and c.account_id=a.account_id and c.id=a.conversation_id
        and p.account_id=c.account_id and p.contact_id=c.contact_id;
  else
    delete from incoming_pending_contacts
      where account_id=new.account_id and contact_id=new.released_contact_id;
  end if;
  return new;
end $$;
revoke all on function public.release_incoming_contact() from public,anon,authenticated;
create trigger release_on_accept after insert on public.incoming_decisions
  for each row when (new.action='accept') execute function public.release_incoming_contact();
create trigger release_on_link after update of linked_at on public.incoming_analyses
  for each row when (old.linked_at is null and new.linked_at is not null)
  execute function public.release_incoming_contact();

-- Mesmo critério antes de DISTINCT, count e paginação da 062.

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_phone_pattern TEXT DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT DISTINCT c.id, c.created_at
    FROM public.visible_contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
      AND (
        p_phone_pattern IS NULL
        OR c.phone_normalized LIKE p_phone_pattern
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated;

-- RF-KOM-002c. Incluir pendências na proteção da conta antiga da 094.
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
    UNION ALL SELECT 1 FROM incoming_pending_contacts WHERE account_id = v_old_account_id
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
