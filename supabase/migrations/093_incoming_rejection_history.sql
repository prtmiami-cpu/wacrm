-- RF-KOM-001a. O vínculo ativo da 092 desaparece no DELETE. O histórico
-- referencia a decisão da 090, cuja chave sobrevive ao negócio.
alter table public.incoming_analyses
  add column rejected_deal_id uuid,
  add unique (account_id,rejected_deal_id),
  add foreign key (account_id,rejected_deal_id)
    references public.incoming_decisions(account_id,deal_id);

-- Só o provisório da própria análise pode originar a referência histórica.
-- A limpeza da FK ativa por ON DELETE SET NULL continua permitida.
create function public.guard_incoming_rejection() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.rejected_deal_id is not null then raise check_violation; end if;
    return new;
  end if;
  if (new.id,new.account_id,new.conversation_id,new.cycle)
     is distinct from (old.id,old.account_id,old.conversation_id,old.cycle)
     or (new.provisional_deal_id is not null and
         new.provisional_deal_id is distinct from old.provisional_deal_id) then
    raise check_violation;
  end if;
  if new.rejected_deal_id is distinct from old.rejected_deal_id then
    if old.rejected_deal_id is not null
       or new.rejected_deal_id is distinct from old.provisional_deal_id
       or not exists (select from incoming_decisions where account_id=old.account_id
                      and deal_id=new.rejected_deal_id and action='reject') then
      raise check_violation;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_incoming_rejection() from public,anon,authenticated;
create trigger guard_incoming_rejection before insert or update on public.incoming_analyses
  for each row execute function public.guard_incoming_rejection();

create function public.freeze_incoming_rejection() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  raise check_violation;
end $$;
revoke all on function public.freeze_incoming_rejection() from public,anon,authenticated;
create trigger freeze_incoming_rejection before update on public.incoming_decisions
  for each row when (old.action='reject' and old.* is distinct from new.*)
  execute function public.freeze_incoming_rejection();

-- Mesmas validações e respostas da 090. Cartões legados sem análise
-- continuam podendo ser recusados sem fabricar uma origem retroativa.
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
end $$;
