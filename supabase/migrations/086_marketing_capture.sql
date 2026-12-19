-- Marketing / Phase 1. Only service RPCs write queue and consent data.
create function public.mkt_stamp() returns trigger language plpgsql set search_path=public as $$
begin new.updated_at=now(); return new; end $$;

create unique index if not exists idx_contacts_account_id_pair on public.contacts(account_id,id);
create unique index if not exists idx_site_channels_account_id_pair on public.site_channels(account_id,id);
create unique index if not exists idx_form_submissions_account_id_pair on public.form_submissions(account_id,id);

create table public.mkt_domains (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 paused_until timestamptz,
host text not null, purpose text not null check (purpose in ('email','page')),
status text not null check (status in ('pending','verified','paused','failed')),
checked_at timestamptz, diagnostics jsonb not null, unique(host,purpose)
);
alter table public.mkt_domains enable row level security;
revoke all on public.mkt_domains from public,anon,authenticated;
grant all on public.mkt_domains to service_role;
create index mkt_domains_account_created on mkt_domains(account_id,created_at desc);
create trigger stamp before update on mkt_domains for each row execute function public.mkt_stamp();
grant select on mkt_domains to authenticated;
create policy mkt_domains_read on mkt_domains for select to authenticated using(public.is_account_member(account_id,'admin'));

create table public.mkt_assets (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 family_id uuid not null, revision int not null check (revision > 0),
kind text not null check (kind in ('form','email','page','popup','thanks')),
status text not null check (status in ('draft','published','archived')),
domain_id uuid, site_channel_id uuid, slug text, blocks jsonb not null, settings jsonb not null,
unique(account_id,family_id,revision),
foreign key(account_id,domain_id) references mkt_domains(account_id,id) on delete no action,
foreign key(account_id,site_channel_id) references site_channels(account_id,id) on delete no action
);
alter table public.mkt_assets enable row level security;
revoke all on public.mkt_assets from public,anon,authenticated;
grant all on public.mkt_assets to service_role;
create index mkt_assets_account_created on mkt_assets(account_id,created_at desc);
create trigger stamp before update on mkt_assets for each row execute function public.mkt_stamp();
create index mkt_assets_domain_id on mkt_assets(account_id,domain_id);
create index mkt_assets_site_channel_id on mkt_assets(account_id,site_channel_id);
grant select on mkt_assets to authenticated;
create policy mkt_assets_read on mkt_assets for select to authenticated using(public.is_account_member(account_id,'admin'));

create table public.mkt_permissions (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 contact_id uuid, address_hmac text not null, channel text not null check(channel in ('email','whatsapp','analytics')),
purpose text not null, policy_version text not null, source text not null,
status text not null check(status in ('pending','granted','revoked','hard_bounce','complaint','expired')),
token_hash text unique, expires_at timestamptz, proof jsonb not null,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete set null (contact_id)
);
alter table public.mkt_permissions enable row level security;
revoke all on public.mkt_permissions from public,anon,authenticated;
grant all on public.mkt_permissions to service_role;
create index mkt_permissions_account_created on mkt_permissions(account_id,created_at desc);
create trigger stamp before update on mkt_permissions for each row execute function public.mkt_stamp();
create index mkt_permissions_contact_id on mkt_permissions(account_id,contact_id);

create table public.mkt_campaigns (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 asset_id uuid not null, domain_id uuid not null, subjects text[] not null check(cardinality(subjects) between 1 and 2),
status text not null check(status in ('draft','scheduled','sending','paused','done','canceled','failed')),
send_at timestamptz, zone text not null, audience_snapshot jsonb not null,
foreign key(account_id,asset_id) references mkt_assets(account_id,id) on delete no action,
foreign key(account_id,domain_id) references mkt_domains(account_id,id) on delete no action
);
alter table public.mkt_campaigns enable row level security;
revoke all on public.mkt_campaigns from public,anon,authenticated;
grant all on public.mkt_campaigns to service_role;
create index mkt_campaigns_account_created on mkt_campaigns(account_id,created_at desc);
create trigger stamp before update on mkt_campaigns for each row execute function public.mkt_stamp();
create index mkt_campaigns_asset_id on mkt_campaigns(account_id,asset_id);
create index mkt_campaigns_domain_id on mkt_campaigns(account_id,domain_id);
grant select on mkt_campaigns to authenticated;
create policy mkt_campaigns_read on mkt_campaigns for select to authenticated using(public.is_account_member(account_id,'admin'));

create table public.mkt_deliveries (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 permission_id uuid not null, mail_kind text not null check(mail_kind in ('confirm','welcome')),
foreign key(account_id,permission_id) references mkt_permissions(account_id,id) on delete cascade,
campaign_id uuid not null, contact_id uuid not null, dedup_key text not null,
variant text not null check(variant in ('A','B')), recipient_hmac text not null,
status text not null check(status in ('queued','leased','accepted','unknown','blocked','failed','canceled')),
due_at timestamptz not null, lease_until timestamptz, attempts int not null check(attempts>=0),
smtp_message_id text unique, verp_hash text unique, dispatch_started_at timestamptz,
error_code text, unique(account_id,dedup_key),
foreign key(account_id,campaign_id) references mkt_campaigns(account_id,id) on delete no action,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade
);
alter table public.mkt_deliveries enable row level security;
revoke all on public.mkt_deliveries from public,anon,authenticated;
grant all on public.mkt_deliveries to service_role;
create index mkt_deliveries_account_created on mkt_deliveries(account_id,created_at desc);
create trigger stamp before update on mkt_deliveries for each row execute function public.mkt_stamp();
create index mkt_deliveries_permission_id on mkt_deliveries(account_id,permission_id);
create index mkt_deliveries_campaign_id on mkt_deliveries(account_id,campaign_id);
create index mkt_deliveries_contact_id on mkt_deliveries(account_id,contact_id);

create table public.mkt_events (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 event_key text not null, kind text not null, occurred_at timestamptz not null,
contact_id uuid, submission_id uuid, delivery_id uuid, visitor_hash text, attributes jsonb not null,
unique(account_id,event_key),
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade,
foreign key(account_id,submission_id) references form_submissions(account_id,id) on delete cascade,
foreign key(account_id,delivery_id) references mkt_deliveries(account_id,id) on delete cascade
);
alter table public.mkt_events enable row level security;
revoke all on public.mkt_events from public,anon,authenticated;
grant all on public.mkt_events to service_role;
create index mkt_events_account_created on mkt_events(account_id,created_at desc);
create trigger stamp before update on mkt_events for each row execute function public.mkt_stamp();
create index mkt_events_contact_id on mkt_events(account_id,contact_id);
create index mkt_events_submission_id on mkt_events(account_id,submission_id);
create index mkt_events_delivery_id on mkt_events(account_id,delivery_id);

create table public.mkt_counters (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.accounts(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(account_id,id),
 bucket text not null, period_start timestamptz not null, total bigint not null check(total>=0),
hourly_limit integer not null default 450 check(hourly_limit > 0),
unique(account_id,bucket,period_start)
);
alter table public.mkt_counters enable row level security;
revoke all on public.mkt_counters from public,anon,authenticated;
grant all on public.mkt_counters to service_role;
create index mkt_counters_account_created on mkt_counters(account_id,created_at desc);
create trigger stamp before update on mkt_counters for each row execute function public.mkt_stamp();

-- Keep the account-empty guard from 085 complete.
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

alter table form_submissions
 add column asset_id uuid,
 add column request_id uuid,
 add column digest text,
 add column review_needed boolean not null default false,
 add unique(account_id,request_id),
 add foreign key(account_id,asset_id) references mkt_assets(account_id,id) on delete no action;
create index mkt_forms_asset on form_submissions(account_id,asset_id);
create unique index mkt_slug on mkt_assets(slug) where kind='form' and status='published';
create index mkt_due on mkt_deliveries(status,due_at,account_id);
create index mkt_lease on mkt_deliveries(lease_until) where status='leased';
create index mkt_address on mkt_permissions(account_id,address_hmac,status);
create index mkt_kind on mkt_events(account_id,kind,occurred_at);
create index mkt_host on mkt_domains(status,checked_at);
create index mkt_email_lookup on contacts(account_id,lower(trim(email)));
create index mkt_active on deals(account_id,contact_id,pipeline_id) where status='open';

create function mkt_writable(a uuid) returns boolean language sql stable set search_path=public as $$
 select exists(select from accounts where id=a and (plan_status='active'
 or (plan_status='trialing' and trial_ends_at>now())
 or (plan_status='past_due' and coalesce(past_due_since,now())>now()-interval '7 days')))
$$;

create function mkt_publish(a uuid, asset uuid, actor uuid) returns text
language plpgsql set search_path=public as $$
declare f mkt_assets; email_asset uuid; campaign uuid;
begin
 select * into strict f from mkt_assets where account_id=a and id=asset and kind='form' for update;
 if not mkt_writable(a) or not exists(select from profiles where account_id=a and user_id=actor
 and account_role in ('admin','owner')) then raise exception 'forbidden'; end if;
 if f.status='published' then return f.slug; end if;
 if f.status<>'draft' or not exists(select from pipelines p join pipeline_stages s on s.pipeline_id=p.id
 where p.account_id=a and p.id=(f.settings->>'pipeline')::uuid and s.id=(f.settings->>'stage')::uuid)
 or not exists(select from site_channels where account_id=a and id=f.site_channel_id and form_enabled)
 or not exists(select from mkt_domains where account_id=a and id=f.domain_id and purpose='email')
 or (f.settings->>'seller' is not null and not exists(select from profiles where account_id=a and id=(f.settings->>'seller')::uuid and account_role<>'viewer'))
 then raise exception 'invalid target'; end if;
 insert into mkt_assets(account_id,family_id,revision,kind,status,domain_id,blocks,settings)
 values(a,gen_random_uuid(),1,'email','published',f.domain_id,f.blocks,'{}') returning id into email_asset;
 insert into mkt_campaigns(account_id,asset_id,domain_id,subjects,status,zone,audience_snapshot)
 values(a,email_asset,f.domain_id,array[f.settings->>'title'],'scheduled','America/Sao_Paulo','{}') returning id into campaign;
 update mkt_assets set status='published',settings=settings||jsonb_build_object('campaign',campaign) where id=f.id;
 insert into mkt_events(account_id,event_key,kind,occurred_at,attributes)
 values(a,'published:'||asset,'published',now(),jsonb_build_object('actor',actor,'reason','form publication'));
 return f.slug;
end $$;

create function mkt_capture(a uuid, site uuid, asset uuid, req uuid, fingerprint text, body jsonb)
returns text language plpgsql set search_path=public as $$
declare
 f mkt_assets; owner_uid uuid; cur text; c uuid; candidates uuid[]; conv uuid; submission uuid;
 prior text; phone_digits text:=regexp_replace(coalesce(body->>'phone',''),'\D','','g');
 mail text:=lower(trim(body->>'email')); pipeline uuid; stage uuid; seller uuid; active_count int;
 perm uuid; field_id uuid; val text; chan text; addr text; accepted boolean; state text;
begin
 if not mkt_writable(a) then return 'blocked'; end if;
 select * into strict f from mkt_assets where id=asset and account_id=a and site_channel_id=site
 and kind='form' and status='published' for share;
 select owner_user_id,default_currency into strict owner_uid,cur from accounts where id=a;
 perform pg_advisory_xact_lock(hashtextextended(a::text||req,0));
 select digest into prior from form_submissions where account_id=a and request_id=req;
 if found then return case when prior=fingerprint then 'duplicate' else 'conflict' end; end if;
 if body->>'ip' is not null then
  insert into mkt_counters(account_id,bucket,period_start,total)
  values(a,'capture:'||(body->>'ip'),date_trunc('minute',now()),1)
  on conflict(account_id,bucket,period_start) do update set total=mkt_counters.total+1 where mkt_counters.total<10;
  if not found then return 'limited'; end if;
 end if;
 if mail is not null then perform pg_advisory_xact_lock(hashtextextended(a::text||mail,0)); end if;
 if phone_digits<>'' then perform pg_advisory_xact_lock(hashtextextended(a::text||phone_digits,1)); end if;
 select array_agg(id) into candidates from contacts where account_id=a and
 ((phone_digits<>'' and phone_normalized=phone_digits) or lower(trim(email))=mail);
 insert into form_submissions(account_id,site_channel_id,asset_id,request_id,digest,payload)
 values(a,site,asset,req,fingerprint,body-'address' - 'ip') returning id into submission;
 if cardinality(candidates)>1 or exists(select from contacts where id=candidates[1] and
 ((mail is not null and nullif(trim(email),'') is not null and lower(trim(email))<>mail)
 or (phone_digits<>'' and phone_normalized<>'' and phone_normalized<>phone_digits))) then
  update form_submissions set review_needed=true where id=submission;
  return 'review';
 end if;
 c:=candidates[1];
 if c is null then
  insert into contacts(account_id,user_id,name,email,phone)
  values(a,owner_uid,coalesce(body->>'name',mail,phone_digits),mail,phone_digits) returning id into c;
 else
  update contacts set email=coalesce(nullif(trim(email),''),mail),phone=case when phone_normalized='' then phone_digits else phone end
  where account_id=a and id=c;
 end if;
 for field_id,val in select key::uuid,value from jsonb_each_text(body->'fields') loop
  if not exists(select from custom_fields where account_id=a and id=field_id) then raise exception 'invalid field'; end if;
  insert into contact_custom_values(contact_id,custom_field_id,value) values(c,field_id,val)
  on conflict(contact_id,custom_field_id) do update set value=excluded.value;
 end loop;
 insert into conversations(account_id,user_id,contact_id,channel) values(a,owner_uid,c,'form')
 on conflict(account_id,contact_id) do update set status=case when conversations.status='closed' then 'open' else conversations.status end
 returning id into conv;
 insert into messages(conversation_id,sender_type,content_type,content_text,message_id,status)
 values(conv,'customer','text',body->>'summary','form_'||submission,'delivered');
 perform bump_conversation_on_inbound(conv,left(body->>'summary',160));
 update form_submissions set contact_id=c,conversation_id=conv where id=submission;
 pipeline:=(f.settings->>'pipeline')::uuid; stage:=(f.settings->>'stage')::uuid; seller:=(f.settings->>'seller')::uuid;
 perform pg_advisory_xact_lock(hashtextextended(c::text||pipeline,0));
 select count(*) into active_count from deals where account_id=a and contact_id=c and pipeline_id=pipeline and status='open';
 if active_count>1 or (seller is not null and not exists(select from profiles where id=seller and account_id=a and account_role<>'viewer')) then
  update form_submissions set review_needed=true where id=submission;
 elsif active_count=0 then
  insert into deals(account_id,user_id,contact_id,conversation_id,pipeline_id,stage_id,title,assigned_to,currency)
  values(a,owner_uid,c,conv,pipeline,stage,f.settings->>'title',seller,cur);
 end if;
 insert into mkt_events(account_id,event_key,kind,occurred_at,contact_id,submission_id,attributes)
 values(a,'form:'||req,'conversion',now(),c,submission,jsonb_build_object('offer',f.settings->>'title','utm',body->'utm'));
 foreach chan in array array['email','whatsapp','analytics'] loop
  addr:=body->'address'->>chan;
  if addr is null then continue; end if;
  accepted:=coalesce((body->'consent'->>chan)::boolean,false);
  state:=case when not accepted then 'revoked' when chan='email' then 'pending' else 'granted' end;
  if chan='email' and exists(select from mkt_permissions where account_id=a and address_hmac=addr
    and status in ('hard_bounce','complaint','revoked') and proof->>'block'='true') then state:='revoked'; end if;
  insert into mkt_permissions(account_id,contact_id,address_hmac,channel,purpose,policy_version,source,status,expires_at,proof)
  values(a,c,addr,chan,'marketing',f.revision::text,f.id::text,state,
    case when state='pending' then now()+interval '24 hours' end,
    jsonb_build_object('submission',submission,'accepted',accepted,'campaign',f.settings->>'campaign')) returning id into perm;
  if state='pending' then
   insert into mkt_deliveries(account_id,campaign_id,contact_id,permission_id,mail_kind,dedup_key,variant,recipient_hmac,status,due_at,attempts)
   values(a,(f.settings->>'campaign')::uuid,c,perm,'confirm','confirm:'||perm,'A',addr,'queued',now(),0);
  end if;
 end loop;
 return 'created';
end $$;

create function mkt_preference(p uuid, action text) returns boolean language plpgsql set search_path=public as $$
declare r mkt_permissions;
begin
 select * into r from mkt_permissions where id=p and channel='email';
 if not found or r.contact_id is null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended(r.address_hmac,0));
 select * into strict r from mkt_permissions where id=p for update;
 if r.contact_id is null then return false; end if;
 if action='unsubscribe' then
  update mkt_permissions set status='revoked',proof=proof||'{"block":true}'::jsonb
   where account_id=r.account_id and address_hmac=r.address_hmac and status not in ('hard_bounce','complaint');
  update mkt_deliveries set status='canceled' where account_id=r.account_id and recipient_hmac=r.address_hmac and status in ('leased','queued') and dispatch_started_at is null;
 elsif action='confirm' then
  if r.status='granted' then return true; end if;
  if r.status<>'pending' or r.expires_at<=now() or exists(select from mkt_permissions where account_id=r.account_id
    and address_hmac=r.address_hmac and proof->>'block'='true') then return false; end if;
  update mkt_permissions set status='granted',proof=proof||jsonb_build_object('confirmed_at',now()) where id=p;
  insert into mkt_deliveries(account_id,campaign_id,contact_id,permission_id,mail_kind,dedup_key,variant,recipient_hmac,status,due_at,attempts)
  values(r.account_id,(r.proof->>'campaign')::uuid,r.contact_id,p,'welcome','welcome:'||p,'A',r.address_hmac,'queued',now(),0)
  on conflict do nothing;
 else return false; end if;
 insert into mkt_events(account_id,event_key,kind,occurred_at,contact_id,attributes)
 values(r.account_id,action||':'||p,action,now(),r.contact_id,'{}') on conflict do nothing;
 return true;
end $$;

create function mkt_reserve(a uuid, domain uuid, daily int, target uuid, msg text, verp text)
returns boolean language plpgsql set search_path=public as $$
declare bucket_key text:='send:'||domain; ceiling int; d mkt_deliveries; h mkt_domains;
begin
 select * into h from mkt_domains where id=domain and account_id=a for update;
 if not found or h.status<>'verified' or h.checked_at is null or h.checked_at<now()-interval '24 hours'
 or h.paused_until>now() or not mkt_writable(a) then return false; end if;
 select * into d from mkt_deliveries where id=target and account_id=a and status='queued' and due_at<=now() for update skip locked;
 if not found then return false; end if;
 if (select count(*) from mkt_events e join mkt_deliveries previous on previous.id=e.delivery_id
     where e.account_id=a and previous.recipient_hmac=d.recipient_hmac and e.kind='soft_bounce'
       and e.occurred_at>now()-interval '7 days')>=3 then
   update mkt_deliveries set due_at=now()+interval '7 days' where id=target;
   return false;
 end if;
 if not exists(select from mkt_campaigns where account_id=a and id=d.campaign_id and domain_id=domain and status in ('sending','scheduled'))
 or not exists(select from mkt_permissions where id=d.permission_id and account_id=a and contact_id=d.contact_id
 and ((d.mail_kind='confirm' and status='pending' and expires_at>now()) or (d.mail_kind='welcome' and status='granted')))
 or exists(select from mkt_permissions where account_id=a and address_hmac=d.recipient_hmac and proof->>'block'='true') then
 update mkt_deliveries set status='blocked' where id=target; return false;
 end if;
 insert into mkt_counters(account_id,bucket,period_start,total) values(a,bucket_key,'epoch',0) on conflict do nothing;
 select least(450,hourly_limit) into ceiling from mkt_counters where account_id=a and bucket=bucket_key and period_start='epoch';
 if exists(select from mkt_counters where account_id=a and bucket=bucket_key and period_start>=now()-interval '1 day'
 having sum(total)>=daily or sum(total) filter(where period_start>=now()-interval '60 minutes')>=ceiling
 or sum(total) filter(where period_start>=date_trunc('minute',now()))>=7+mod(floor(extract(epoch from now())/60),2)) then return false; end if;
 insert into mkt_counters(account_id,bucket,period_start,total) values(a,bucket_key,date_trunc('second',now()),1)
 on conflict(account_id,bucket,period_start) do update set total=mkt_counters.total+1;
 update mkt_deliveries set status='leased',lease_until=now()+interval '90 seconds',attempts=attempts+1,
 smtp_message_id=msg,verp_hash=verp,dispatch_started_at=now() where id=target;
 return true;
end $$;

create function mkt_feedback(target uuid, event_id text, reason text) returns boolean
language plpgsql set search_path=public as $$
declare d mkt_deliveries; dom uuid; sent int; hard int; complaints int;
begin
 select * into strict d from mkt_deliveries where id=target;
 select domain_id into strict dom from mkt_campaigns where id=d.campaign_id;
 perform 1 from mkt_domains where id=dom for update;
 insert into mkt_events(account_id,contact_id,delivery_id,kind,occurred_at,event_key,attributes)
 values(d.account_id,d.contact_id,target,reason,now(),'return:'||event_id,'{}') on conflict do nothing;
 if not found then return false; end if;
 if reason in ('complaint','hard_bounce') then
  update mkt_permissions set status=reason,proof=proof||'{"block":true}'::jsonb
   where account_id=d.account_id and address_hmac=d.recipient_hmac;
  update mkt_deliveries set status='blocked',error_code=reason where account_id=d.account_id
   and recipient_hmac=d.recipient_hmac and status='queued';
 elsif reason='soft_bounce' and (select count(*) from mkt_events e join mkt_deliveries x on x.id=e.delivery_id
 where e.account_id=d.account_id and x.recipient_hmac=d.recipient_hmac and e.kind=reason and e.occurred_at>now()-interval '7 days')>=3 then
  update mkt_deliveries set due_at=now()+interval '7 days' where account_id=d.account_id and recipient_hmac=d.recipient_hmac and status='queued';
 end if;
 select count(distinct x.id),count(distinct x.id) filter(where e.kind='hard_bounce'),
 count(distinct x.id) filter(where e.kind='complaint') into sent,hard,complaints
 from mkt_deliveries x join mkt_campaigns m on m.id=x.campaign_id left join mkt_events e on e.delivery_id=x.id
 where m.domain_id=dom and x.status='accepted' and x.dispatch_started_at>=now()-interval '24 hours';
 if sent>=1000 and (hard*20>=sent or complaints*1000>=sent) then
  update mkt_domains set status='paused' where id=dom;
 end if;
 return true;
end $$;

create function mkt_forget(a uuid, target uuid, actor uuid, receipt text)
returns boolean language plpgsql set search_path=public as $$
begin
 if not exists(select from profiles where account_id=a and user_id=actor and account_role='owner') then raise exception 'forbidden'; end if;
 perform 1 from contacts where account_id=a and id=target for update;
 if not found then return false; end if;
 insert into mkt_counters(account_id,bucket,period_start,total)
 select a,'history:'||kind,date_trunc('day',occurred_at),count(*) from mkt_events
 where account_id=a and contact_id=target group by kind,date_trunc('day',occurred_at)
 on conflict(account_id,bucket,period_start) do update set total=mkt_counters.total+excluded.total;
 delete from form_submissions where account_id=a and (contact_id=target or
 (review_needed and exists(select from contacts c where c.id=target and c.account_id=a and
 (lower(payload->>'email')=lower(c.email) or (c.phone_normalized<>'' and payload->>'phone'=c.phone_normalized)))));
 delete from mkt_deliveries where account_id=a and contact_id=target;
 update mkt_permissions set proof='{"block":true}',token_hash=null,contact_id=null,status='revoked',source='privacy'
 where account_id=a and contact_id=target;
 update deals set conversation_id=null, title='Contato removido',notes=null where account_id=a and contact_id=target;
 delete from contacts where account_id=a and id=target;
 insert into mkt_events(account_id,event_key,kind,occurred_at,attributes) values(a,receipt,'erased',now(),'{}');
 return true;
end $$;

-- No API role can invoke a privileged routine directly.
do $$ declare fn regprocedure;
begin
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
 and proname in ('mkt_stamp','mkt_publish','mkt_capture','mkt_preference','mkt_reserve','mkt_feedback','mkt_forget','mkt_writable')
 loop
  execute format('revoke all on function %s from public,anon,authenticated',fn);
  execute format('grant execute on function %s to service_role',fn);
 end loop;
end $$;
