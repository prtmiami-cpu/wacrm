-- Account/domain binding is operator-only. Inherit 086 RLS and service-only writes.
alter table public.mkt_domains
 add column email_provider text check (email_provider = 'brevo' and purpose = 'email'),
 add column sender_local text not null default 'contato'
   check (sender_local ~ '^[a-z0-9][a-z0-9_+-]{0,63}$'),
 add column sending_enabled boolean not null default false,
 add column contract_approved boolean not null default false,
 add column technical_approved boolean not null default false,
 add column reputation_checked_at timestamptz,
 add column daily_limit integer not null default 50 check (daily_limit between 1 and 10800);
create unique index mkt_one_sender on public.mkt_domains(account_id)
 where email_provider is not null;
alter table public.mkt_deliveries add column brevo_message_id text unique;

-- No tenant ID from the webhook. Match the reservation and the recipient digest.
create function public.mkt_brevo_event(target uuid, recipient text, mid text, kind_in text,
 event_id text, happened timestamptz) returns boolean
language plpgsql set search_path=public as $$
declare d mkt_deliveries;
begin
 if kind_in not in ('delivered','open','click','hard_bounce','soft_bounce','complaint','unsubscribe')
 or nullif(mid,'') is null or happened is null then return false; end if;
 select x.* into d from mkt_deliveries x
 join mkt_campaigns c on c.account_id=x.account_id and c.id=x.campaign_id
 join mkt_domains h on h.account_id=x.account_id and h.id=c.domain_id
 where x.id=target and x.recipient_hmac=recipient and h.email_provider='brevo'
 and x.dispatch_started_at is not null and x.status in ('leased','accepted','unknown')
 and (x.brevo_message_id is null or x.brevo_message_id=mid)
 for update of h,x;
 if not found then return false; end if;
 if kind_in in ('open','click') and not exists(
   select from mkt_permissions p join mkt_permissions analytics
   on analytics.account_id=p.account_id and analytics.contact_id=p.contact_id
   and analytics.proof->>'submission'=p.proof->>'submission'
   where p.id=d.permission_id and p.account_id=d.account_id
   and analytics.channel='analytics' and analytics.status='granted'
 ) then return false; end if;
 update mkt_deliveries set brevo_message_id=mid where id=target and brevo_message_id is null;
 if kind_in in ('hard_bounce','soft_bounce','complaint') then
   return mkt_feedback(target,event_id,kind_in);
 end if;
 if kind_in='unsubscribe' then
   if exists(select from mkt_events where account_id=d.account_id
     and event_key='unsubscribe:'||d.permission_id) then return false; end if;
   return mkt_preference(d.permission_id,'unsubscribe');
 end if;
 insert into mkt_events(account_id,contact_id,delivery_id,kind,occurred_at,event_key,attributes)
 values(d.account_id,d.contact_id,target,kind_in,happened,event_id,'{"provider":"brevo"}')
 on conflict do nothing;
 return found;
end $$;
revoke all on function public.mkt_brevo_event(uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.mkt_brevo_event(uuid,text,text,text,text,timestamptz) to service_role;

-- Recheck operator approvals under the same lock as quota and consent.
create function public.mkt_brevo_reserve(a uuid, domain uuid, target uuid, msg text, verp text)
returns boolean language plpgsql set search_path=public as $$
declare quota integer;
begin
 select daily_limit into quota from mkt_domains
 where account_id=a and id=domain and email_provider='brevo'
 and sending_enabled and contract_approved and technical_approved
 and reputation_checked_at between now()-interval '24 hours' and now()
 and diagnostics->>'Brevo'='true'
 and msg='<'||target||'@'||host||'>' for update;
 if not found then return false; end if;
 return mkt_reserve(a,domain,quota,target,msg,verp);
end $$;
revoke all on function public.mkt_brevo_reserve(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.mkt_brevo_reserve(uuid,uuid,uuid,text,text) to service_role;
