-- RF-KOM-002a. Restaurar funis editados entre a 089 e esta migration.
alter table public.pipeline_stages
  add column incoming_enabled boolean not null default true,
  alter column position set default 1;

insert into public.pipeline_stages(pipeline_id, name, position, kind)
select p.id, 'Entrada', 0, 'incoming' from public.pipelines p
where not exists (select from public.pipeline_stages where pipeline_id=p.id and kind='incoming');

update public.pipeline_stages set name='Entrada', position=0
where kind='incoming' and (name<>'Entrada' or position<>0);

-- O editor antigo podia gravar a primeira etapa normal em zero.
with shifted as (
  select pipeline_id, 1-min(position) as delta from public.pipeline_stages
  where kind='normal' group by pipeline_id having min(position)<1
)
update public.pipeline_stages s set position=s.position+shifted.delta
from shifted where s.pipeline_id=shifted.pipeline_id and s.kind='normal';

-- O índice pipeline_one_incoming da 089 garante unicidade inclusive sob concorrência.
alter table public.pipeline_stages add constraint incoming_system_position check (
  (kind='incoming' and name='Entrada' and position=0)
  or (kind='normal' and position>0 and incoming_enabled)
);

create function public.protect_incoming_stage() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  enabled boolean;
begin
  if tg_op='DELETE' then
    -- A cascata do próprio funil ocorre depois da remoção do pai.
    if not exists(select from pipelines where id=old.pipeline_id) then return old; end if;
    if old.kind='incoming' then raise check_violation; end if;
  elsif tg_op='UPDATE' then
    if old.kind<>new.kind or (old.kind='incoming' and
        (old.id<>new.id or old.pipeline_id<>new.pipeline_id or old.name<>new.name or old.position<>new.position))
    then raise check_violation; end if;

    if old.kind='incoming' and old.incoming_enabled<>new.incoming_enabled then
      if not exists (
        select from pipelines p join accounts a on a.id=p.account_id
        where p.id=old.pipeline_id and is_account_member(a.id,'admin')
          and (a.plan_status='active' or (a.plan_status='trialing' and a.trial_ends_at>now())
            or (a.plan_status='past_due' and (a.past_due_since is null or a.past_due_since>now()-interval '7 days')))
      ) then raise insufficient_privilege; end if;
      if not new.incoming_enabled and not exists (
        select from pipeline_stages where pipeline_id=old.pipeline_id and kind='normal'
      ) then raise check_violation; end if;
    end if;
  end if;

  -- Serializar a retirada de destinos normais com a troca de estado.
  if tg_op='DELETE' or (tg_op='UPDATE' and old.pipeline_id<>new.pipeline_id) then
    select incoming_enabled into enabled from pipeline_stages
      where pipeline_id=old.pipeline_id and kind='incoming' for update;
    if not enabled and not exists (
      select from pipeline_stages where pipeline_id=old.pipeline_id and kind='normal' and id<>old.id
    ) then raise check_violation; end if;
    if tg_op='DELETE' then return old; end if;
  end if;

  if new.kind='normal' and lower(btrim(new.name))='entrada'
     and (tg_op='INSERT' or old.name<>new.name or old.pipeline_id<>new.pipeline_id)
  then raise check_violation; end if;
  return new;
end $$;
revoke all on function public.protect_incoming_stage() from public,anon,authenticated;
create trigger protect_incoming_stage before insert or update or delete on public.pipeline_stages
  for each row execute function public.protect_incoming_stage();

-- RLS da 017 e papel da sessão também valem para a chamada direta da RPC.
create function public.set_incoming_enabled(p_account uuid,p_pipeline uuid,p_enabled boolean)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not is_account_member(p_account,'admin') then raise insufficient_privilege; end if;
  update pipeline_stages s set incoming_enabled=p_enabled
    from pipelines p where p.id=p_pipeline and p.account_id=p_account
      and s.pipeline_id=p.id and s.kind='incoming'
    returning jsonb_build_object('id',s.id,'pipeline_id',s.pipeline_id,'enabled',s.incoming_enabled,
      'position',s.position) into result;
  return result;
end $$;
revoke all on function public.set_incoming_enabled(uuid,uuid,boolean) from public,anon;
grant execute on function public.set_incoming_enabled(uuid,uuid,boolean) to authenticated;

-- RF-KOM-001b. O INSERT da 089 segue na transação da 090. Resolver antes
-- do INSERT evita um evento de passagem pela Entrada quando ela está inativa.
create function public.route_incoming_lead() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare enabled boolean;
begin
  select s.incoming_enabled into enabled from pipeline_stages s join pipelines p on p.id=s.pipeline_id
    where p.account_id=new.account_id and p.id=new.pipeline_id and s.id=new.stage_id
      and s.kind='incoming' for share of s;
  if not enabled then
    select id into strict new.stage_id from pipeline_stages
      where pipeline_id=new.pipeline_id and kind='normal' order by position,id limit 1 for share;
  end if;
  return new;
end $$;
revoke all on function public.route_incoming_lead() from public,anon,authenticated;
create trigger route_incoming_lead before insert on public.deals
  for each row when (new.inbound_message_id is not null) execute function public.route_incoming_lead();
