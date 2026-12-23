-- RF-KOM-002d D18: explicit, administrative, account-bound intervention.
-- Only authenticated administrators can make audited human decisions.
-- The service role leases and processes; it cannot act as an admin.

-- Mirror the account billing write policy (070 / billing/access.ts).
create function public.meta_account_write_enabled(p_account uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public
as $$
  select exists (select 1 from public.accounts a where a.id=p_account and (
    a.plan_status='active'
    or (a.plan_status='trialing' and a.trial_ends_at > statement_timestamp())
    or (a.plan_status='past_due' and (
      a.past_due_since is null or a.past_due_since + interval '7 days' > statement_timestamp()
    ))
  ));
$$;
revoke all on function public.meta_account_write_enabled(uuid) from public,anon,authenticated,service_role;

-- The default (5) does not require a settings row. Changing the limit affects
-- subsequently admitted events only; never silently reset an existing event.
create function public.configure_meta_attempts(p_account uuid,p_max_attempts integer) returns void
language plpgsql security definer set search_path=pg_catalog,public
as $$
begin
  if p_account is null or auth.uid() is null
     or not public.is_account_member(p_account,'admin')
     or not public.meta_account_write_enabled(p_account) then
    raise insufficient_privilege;
  end if;
  if p_max_attempts is null or p_max_attempts not between 1 and 20 then
    raise exception 'Invalid inbound attempt limit' using errcode='22023';
  end if;
  insert into public.meta_inbound_settings(account_id,max_attempts,changed_by)
    values(p_account,p_max_attempts,auth.uid())
    on conflict(account_id) do update
      set max_attempts=excluded.max_attempts,changed_by=excluded.changed_by,updated_at=clock_timestamp();
end;
$$;
revoke all on function public.configure_meta_attempts(uuid,integer) from public,anon,service_role;
grant execute on function public.configure_meta_attempts(uuid,integer) to authenticated;

create function public.resolve_meta_block(
  p_event uuid,p_action text,p_reason text,p_confirm_discard boolean default false
) returns boolean
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_event public.meta_inbound_events%rowtype;
  v_actor uuid := auth.uid();
  v_now timestamptz;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('resume','discard')
     or p_reason is null or length(btrim(p_reason)) not between 1 and 500
     or (p_action='discard' and p_confirm_discard is distinct from true) then
    raise exception 'Invalid intervention or missing explicit discard confirmation' using errcode='22023';
  end if;
  -- Nonexistent and unauthorized IDs are indistinguishable. Never accept
  -- caller-supplied actor or account identity for the decision.
  select * into v_event from public.meta_inbound_events e
    where e.id=p_event and public.is_account_member(e.account_id,'admin')
      and public.meta_account_write_enabled(e.account_id) for update;
  if not found or v_event.status <> 'blocked' then return false; end if;
  v_now := clock_timestamp();
  update public.meta_inbound_alerts
    set action=p_action,resolved_at=v_now,resolved_by=v_actor,reason=btrim(p_reason)
    where account_id=v_event.account_id and event_id=v_event.id and resolved_at is null;
  if not found then
    raise exception 'Blocked event without unresolved alert' using errcode='23514';
  end if;
  if p_action='resume' then
    update public.meta_inbound_events
      set status='pending',blocked_at=null,attempts=0,available_at=v_now where id=v_event.id;
  else
    update public.meta_inbound_events
      set status='discarded',blocked_at=null,finished_at=v_now where id=v_event.id;
  end if;
  return true;
end;
$$;
revoke all on function public.resolve_meta_block(uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.resolve_meta_block(uuid,text,text,boolean) to authenticated;
