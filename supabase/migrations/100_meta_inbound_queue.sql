-- RF-KOM-002d D12, D17, D18: durable reception and fenced work reservations.
-- The server authenticates Meta and resolves the account/flow before enqueue.
-- Identity is scoped by account + channel. A stable event_key identifies the
-- provider event; a stable flow_key identifies the independent ordered flow.
-- Insertion order (sequence allocated under the flow row lock), not a provider
-- timestamp, orders delivery processing. The timestamp policy is separate.
-- No payload is exposed to browsers, including administrator alert queries.

create table public.meta_inbound_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  changed_by uuid not null,
  updated_at timestamptz not null default clock_timestamp()
);

create table public.meta_inbound_flows (
  account_id uuid not null references public.accounts(id) on delete cascade,
  channel text not null check (channel in ('whatsapp','instagram')),
  flow_key text not null check (length(flow_key) between 1 and 1024),
  primary key (account_id,channel,flow_key)
);

create table public.meta_inbound_events (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  channel text not null check (channel in ('whatsapp','instagram')),
  flow_key text not null,
  event_key text not null check (length(event_key) between 1 and 1024),
  queue_position bigint generated always as identity,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  received_at timestamptz not null check (isfinite(received_at)),
  enqueued_at timestamptz not null default clock_timestamp(),
  available_at timestamptz not null default clock_timestamp(),
  status text not null default 'pending'
    check (status in ('pending','reserved','completed','blocked','discarded')),
  -- The account-configured limit is captured on admission. Resume starts a
  -- fresh attempt cycle; total_attempts remains monotonic across resumes.
  max_attempts integer not null check (max_attempts between 1 and 20),
  attempts integer not null default 0 check (attempts between 0 and max_attempts),
  total_attempts bigint not null default 0 check (total_attempts >= attempts),
  reservation_id uuid,
  worker_id uuid,
  reserved_until timestamptz,
  last_error_code text check (last_error_code in (
    'processing_error','internal_conflict','invalid_event','account_read_only','lease_expired'
  )),
  blocked_at timestamptz,
  finished_at timestamptz,
  unique (account_id,id),
  unique (account_id,channel,event_key),
  foreign key (account_id,channel,flow_key)
    references public.meta_inbound_flows(account_id,channel,flow_key) on delete cascade,
  check (
    (status = 'reserved' and reservation_id is not null and worker_id is not null and reserved_until is not null)
    or (status <> 'reserved' and reservation_id is null and worker_id is null and reserved_until is null)
  ),
  check ((status = 'blocked') = (blocked_at is not null)),
  check ((status in ('completed','discarded')) = (finished_at is not null))
);

create index meta_inbound_flow_heads on public.meta_inbound_events
  (account_id,channel,flow_key,queue_position)
  where status in ('pending','reserved','blocked');
create index meta_inbound_claimable on public.meta_inbound_events (queue_position)
  where status in ('pending','reserved');

-- Every blockage has a durable incident. Resolutions are retained, not
-- overwritten by later blockages. Do not put free provider payload/errors here.
create table public.meta_inbound_alerts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  event_id uuid not null,
  channel text not null check (channel in ('whatsapp','instagram')),
  blocked_at timestamptz not null,
  error_code text not null check (error_code in (
    'processing_error','internal_conflict','invalid_event','account_read_only','lease_expired'
  )),
  attempts integer not null check (attempts > 0),
  total_attempts bigint not null check (total_attempts >= attempts),
  action text check (action in ('resume','discard')),
  resolved_at timestamptz,
  resolved_by uuid,
  reason text check (length(btrim(reason)) between 1 and 500),
  unique (account_id,id),
  foreign key (account_id,event_id) references public.meta_inbound_events(account_id,id) on delete cascade,
  check (
    (action is null and resolved_at is null and resolved_by is null and reason is null)
    or (action is not null and resolved_at is not null and resolved_by is not null and reason is not null)
  )
);
create unique index meta_inbound_unresolved_alert on public.meta_inbound_alerts (account_id,event_id)
  where resolved_at is null;
create index meta_inbound_account_alerts on public.meta_inbound_alerts (account_id,blocked_at desc);

alter table public.meta_inbound_settings enable row level security;
alter table public.meta_inbound_flows enable row level security;
alter table public.meta_inbound_events enable row level security;
alter table public.meta_inbound_alerts enable row level security;
revoke all on table public.meta_inbound_settings, public.meta_inbound_flows,
  public.meta_inbound_events, public.meta_inbound_alerts from public, anon, authenticated, service_role;
revoke all on sequence public.meta_inbound_events_queue_position_seq from public, anon, authenticated, service_role;

-- RLS + explicit privileges. Only RPCs can admit, lease, finish or intervene.
create policy meta_settings_admin_read on public.meta_inbound_settings for select to authenticated
  using (public.is_account_member(account_id,'admin'));
create policy meta_alert_admin_read on public.meta_inbound_alerts for select to authenticated
  using (public.is_account_member(account_id,'admin'));
grant select on public.meta_inbound_settings,public.meta_inbound_alerts to authenticated;
-- The server may inspect previously proven flow identities; never select payload
-- through direct table access and never mutate state outside the RPCs.
grant select on public.meta_inbound_flows to service_role;
grant select (account_id,channel,flow_key,event_key) on public.meta_inbound_events to service_role;

create function public.enqueue_meta(
  p_account uuid, p_channel text, p_flow text, p_event_key text,
  p_payload jsonb, p_received_at timestamptz
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_id uuid;
  v_flow text;
  v_limit integer;
begin
  if p_account is null or p_channel is null or p_channel not in ('whatsapp','instagram')
     or p_flow is null or length(btrim(p_flow)) not between 1 and 1024
     or p_event_key is null or length(btrim(p_event_key)) not between 1 and 1024
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or p_received_at is null or not isfinite(p_received_at) then
    raise exception 'Invalid inbound event' using errcode='22023';
  end if;

  insert into public.meta_inbound_flows(account_id,channel,flow_key)
  values (p_account,p_channel,p_flow) on conflict do nothing;
  perform 1 from public.meta_inbound_flows
    where account_id=p_account and channel=p_channel and flow_key=p_flow for update;

  select coalesce((select s.max_attempts from public.meta_inbound_settings s
    where s.account_id=p_account),5) into v_limit;

  insert into public.meta_inbound_events(account_id,channel,flow_key,event_key,payload,received_at,max_attempts)
  values (p_account,p_channel,p_flow,p_event_key,p_payload,p_received_at,v_limit)
  on conflict (account_id,channel,event_key) do nothing returning id into v_id;
  if v_id is not null then return v_id; end if;

  select e.id,e.flow_key into v_id,v_flow from public.meta_inbound_events e
    where e.account_id=p_account and e.channel=p_channel and e.event_key=p_event_key;
  if not found or v_flow is distinct from p_flow then
    -- Fail closed if the same provider key is presented as a different flow;
    -- never silently reassign a persisted identity or replace its payload.
    raise exception 'Inbound event identity conflict' using errcode='23505';
  end if;
  return v_id;
end;
$$;
revoke all on function public.enqueue_meta(uuid,text,text,text,jsonb,timestamptz)
  from public,anon,authenticated;
grant execute on function public.enqueue_meta(uuid,text,text,text,jsonb,timestamptz) to service_role;

-- A signed webhook may contain several events. Persist all or none. Lock
-- the set of flows in a deterministic order before inserting events in the
-- supplied order, avoiding lock-order inversions across overlapping batches.
create function public.enqueue_meta_batch(p_events jsonb) returns setof uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_item jsonb;
  v_lock record;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'Invalid inbound event batch' using errcode='22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception 'Inbound event batch too large' using errcode='22023';
  end if;
  for v_lock in
    select distinct (j.item->>'account')::uuid as account_id,
      j.item->>'channel' as channel, j.item->>'flow' as flow_key
      from jsonb_array_elements(p_events) as j(item)
      order by 1,2,3
  loop
    insert into public.meta_inbound_flows(account_id,channel,flow_key)
      values(v_lock.account_id,v_lock.channel,v_lock.flow_key) on conflict do nothing;
    perform 1 from public.meta_inbound_flows f
      where f.account_id=v_lock.account_id and f.channel=v_lock.channel and f.flow_key=v_lock.flow_key
      for update;
  end loop;
  for v_item in select j.item from jsonb_array_elements(p_events) with ordinality as j(item,n) order by j.n
  loop
    return next public.enqueue_meta(
      (v_item->>'account')::uuid, v_item->>'channel', v_item->>'flow',
      v_item->>'event_key', v_item->'payload', (v_item->>'received_at')::timestamptz
    );
  end loop;
  return;
end;
$$;
revoke all on function public.enqueue_meta_batch(jsonb) from public,anon,authenticated;
grant execute on function public.enqueue_meta_batch(jsonb) to service_role;

-- Internal helper: called only under the event row lock. State and incident
-- are one transaction. The checked reservation/state prevents stale writes.
create function public.block_meta_event(p_event uuid,p_error_code text) returns void
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_event public.meta_inbound_events%rowtype;
begin
  update public.meta_inbound_events
    set status='blocked',last_error_code=p_error_code,blocked_at=clock_timestamp(),
        reservation_id=null,worker_id=null,reserved_until=null
    where id=p_event and status='reserved' and attempts=max_attempts
    returning * into v_event;
  if not found then raise exception 'Invalid block transition' using errcode='23514'; end if;
  insert into public.meta_inbound_alerts(account_id,event_id,channel,blocked_at,error_code,attempts,total_attempts)
    values(v_event.account_id,v_event.id,v_event.channel,v_event.blocked_at,p_error_code,
      v_event.attempts,v_event.total_attempts);
end;
$$;
revoke all on function public.block_meta_event(uuid,text) from public,anon,authenticated,service_role;

create function public.claim_meta(p_worker uuid,p_limit integer default 10,p_lease_seconds integer default 120)
returns setof public.meta_inbound_events
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_event public.meta_inbound_events%rowtype;
  v_claimed public.meta_inbound_events%rowtype;
  v_now timestamptz;
begin
  if p_worker is null or p_limit is null or p_limit not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'Invalid inbound reservation parameters' using errcode='22023';
  end if;
  -- An unprocessed predecessor (including reserved, blocked, or backed-off)
  -- prevents any later event in that exact flow from being reserved.
  -- Workers skip each other's row locks, not a predecessor's position.
  for v_event in
    select e.* from public.meta_inbound_events e
    where ((e.status='pending' and e.available_at <= clock_timestamp())
       or (e.status='reserved' and e.reserved_until <= clock_timestamp()))
      and not exists (
        select 1 from public.meta_inbound_events prior
        where prior.account_id=e.account_id and prior.channel=e.channel
          and prior.flow_key=e.flow_key and prior.queue_position < e.queue_position
          and prior.status in ('pending','reserved','blocked')
      )
    order by e.queue_position limit p_limit for update of e skip locked
  loop
    v_now := clock_timestamp();
    if v_event.status='reserved' and v_event.reserved_until > v_now then continue; end if;
    if v_event.attempts >= v_event.max_attempts then
      perform public.block_meta_event(v_event.id,'lease_expired');
      continue;
    end if;
    update public.meta_inbound_events
      set status='reserved',reservation_id=gen_random_uuid(),worker_id=p_worker,
          reserved_until=v_now+make_interval(secs=>p_lease_seconds),
          attempts=attempts+1,total_attempts=total_attempts+1
      where id=v_event.id returning * into v_claimed;
    return next v_claimed;
  end loop;
  return;
end;
$$;
revoke all on function public.claim_meta(uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.claim_meta(uuid,integer,integer) to service_role;

create function public.finish_meta(
  p_event uuid,p_worker uuid,p_reservation uuid,p_success boolean,p_error_code text default null
) returns boolean
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_event public.meta_inbound_events%rowtype;
  v_now timestamptz;
  v_error text;
begin
  if p_event is null or p_worker is null or p_reservation is null or p_success is null then
    return false;
  end if;
  select * into v_event from public.meta_inbound_events where id=p_event for update;
  v_now := clock_timestamp(); -- Effective check after waiting for the lock.
  if not found or v_event.status <> 'reserved'
     or v_event.reservation_id is distinct from p_reservation
     or v_event.worker_id is distinct from p_worker or v_event.reserved_until <= v_now then
    return false;
  end if;
  if p_success then
    update public.meta_inbound_events
      set status='completed',finished_at=v_now,last_error_code=null,
          reservation_id=null,worker_id=null,reserved_until=null where id=p_event;
  else
    v_error := coalesce(p_error_code,'processing_error');
    if v_error not in ('processing_error','internal_conflict','invalid_event','account_read_only') then
      raise exception 'Invalid inbound error code' using errcode='22023';
    end if;
    if v_event.attempts>=v_event.max_attempts then
      perform public.block_meta_event(p_event,v_error);
    else
      update public.meta_inbound_events
        set status='pending',last_error_code=v_error,available_at=v_now+interval '30 seconds',
            reservation_id=null,worker_id=null,reserved_until=null where id=p_event;
    end if;
  end if;
  return true;
end;
$$;
revoke all on function public.finish_meta(uuid,uuid,uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.finish_meta(uuid,uuid,uuid,boolean,text) to service_role;
