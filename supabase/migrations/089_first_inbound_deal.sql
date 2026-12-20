-- RF-KOM-001. Uma entrega só produz efeitos se o INSERT da 037 vencer.
-- O formulário (inclusive mkt_capture) não fornece origem de chat.
alter table public.messages add column inbound_channel text
  check (inbound_channel in ('whatsapp','instagram','webchat') and sender_type = 'customer'
         or inbound_channel is null);
-- Referência interna para impedir uma segunda criação pela automação do mesmo evento.
alter table public.deals add column inbound_message_id uuid,
  add column inbound_channel text
  check (inbound_channel in ('whatsapp','instagram','webchat'));
create unique index deals_inbound_message on public.deals(account_id,inbound_message_id)
  where inbound_message_id is not null;
alter table public.conversations add column lead_inbound_at timestamptz;

-- Não confundir o primeiro chat com uma submissão de formulário nem
-- consumir first_inbound_at, reservado para os fluxos e automações.
update public.conversations c
set lead_inbound_at = coalesce(c.first_inbound_at, c.created_at, now())
where c.first_inbound_at is not null or exists (
  select from public.messages m where m.conversation_id=c.id and m.sender_type='customer'
    and left(coalesce(m.message_id,''),5) <> 'form_'
);

create unique index pipelines_account_pair on public.pipelines(account_id,id);
alter table public.whatsapp_config add column incoming_pipeline_id uuid,
  add foreign key(account_id,incoming_pipeline_id) references public.pipelines(account_id,id)
  on delete set null (incoming_pipeline_id);
alter table public.instagram_config add column incoming_pipeline_id uuid,
  add foreign key(account_id,incoming_pipeline_id) references public.pipelines(account_id,id)
  on delete set null (incoming_pipeline_id);
alter table public.site_channels add column incoming_pipeline_id uuid,
  add foreign key(account_id,incoming_pipeline_id) references public.pipelines(account_id,id)
  on delete set null (incoming_pipeline_id);

alter table public.pipeline_stages add column kind text not null default 'normal'
  check (kind in ('normal','incoming'));
create unique index pipeline_one_incoming on public.pipeline_stages(pipeline_id) where kind='incoming';
update public.pipeline_stages set position=position+1;
insert into public.pipeline_stages(pipeline_id,name,position,kind)
select id,'Entrada',0,'incoming' from public.pipelines;

create function public.init_incoming_stage() returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  insert into public.pipeline_stages(pipeline_id,name,position,kind)
    values(new.id,'Entrada',0,'incoming');
  return new;
end $$;
revoke all on function public.init_incoming_stage() from public, anon, authenticated;
create trigger init_incoming_stage after insert on public.pipelines
  for each row execute function public.init_incoming_stage();

-- Mesmo caminho para a primeira visita ao quadro e a primeira mensagem.
-- SECURITY INVOKER: o quadro continua sujeito a RLS. Só serializar a
-- inicialização quando não existe funil, com nova leitura após a espera.
create function public.ensure_first_pipeline(
  p_account uuid, p_name text default 'Pipeline de vendas',
  p_stages text[] default array['Novo lead','Qualificado','Proposta enviada','Negociação','Ganho']
) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  chosen uuid;
  owner_id uuid;
  colors text[] := array['#3b82f6','#eab308','#8b5cf6','#f97316','#22c55e'];
begin
  select id into chosen from pipelines where account_id=p_account order by created_at,id limit 1;
  if found then return chosen; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 89));
  select id into chosen from pipelines where account_id=p_account order by created_at,id limit 1;
  if found then return chosen; end if;
  select owner_user_id into strict owner_id from accounts where id=p_account;
  insert into pipelines(account_id,user_id,name) values(p_account,owner_id,p_name)
    returning id into chosen;
  insert into pipeline_stages(pipeline_id,name,color,position)
    select chosen,p_stages[i],colors[i],i from generate_series(1,5) as i;
  return chosen;
end $$;
revoke all on function public.ensure_first_pipeline(uuid,text,text[]) from public, anon;
grant execute on function public.ensure_first_pipeline(uuid,text,text[]) to authenticated, service_role;

create function public.resolve_first_inbound_deal() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chat conversations%rowtype;
  person contacts%rowtype;
  tenant accounts%rowtype;
  funnel uuid;
  entry uuid;
  existing uuid[];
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
           tenant.default_currency,new.inbound_channel,new.id,'open');
  return new;
end $$;
revoke all on function public.resolve_first_inbound_deal() from public,anon,authenticated;
create trigger first_inbound_deal after insert on public.messages for each row
  when (new.sender_type='customer' and new.inbound_channel is not null)
  execute function public.resolve_first_inbound_deal();
