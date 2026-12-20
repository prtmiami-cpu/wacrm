-- Brevo manages IP reputation. mkt_reserve still checks domain freshness and pauses.
create or replace function public.mkt_brevo_reserve(a uuid, domain uuid, target uuid, msg text, verp text)
returns boolean language plpgsql set search_path=public as $$
declare quota integer;
begin
 select daily_limit into quota from mkt_domains
 where account_id=a and id=domain and email_provider='brevo'
 and sending_enabled and contract_approved and technical_approved
 and diagnostics->>'Brevo'='true'
 and msg='<'||target||'@'||host||'>' for update;
 if not found then return false; end if;
 return mkt_reserve(a,domain,quota,target,msg,verp);
end $$;
revoke all on function public.mkt_brevo_reserve(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.mkt_brevo_reserve(uuid,uuid,uuid,text,text) to service_role;

alter table public.mkt_domains drop column reputation_checked_at;
