import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { vector } from '@electric-sql/pglite-pgvector'
import { readFileSync, readdirSync } from 'node:fs'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

import { POST as linkPost } from '@/app/api/conversations/[id]/incoming/route'
import { PATCH } from '@/app/api/pipelines/[id]/incoming/route'
import { POST } from '@/app/api/deals/[id]/incoming/route'
import { createClient } from '@/lib/supabase/server'

const db = new PGlite({ extensions: { uuid_ossp, vector } })
const id = () => crypto.randomUUID()
const value = async (sql: string) =>
  Object.values((await db.query<Record<string, string>>(sql)).rows[0])[0]

let pendingBefore097: Awaited<ReturnType<typeof pending>>
let legacyContact: string
let legacyStage: string
let legacyMultiple: { o: Awaited<ReturnType<typeof multiple>>; a: string; other: string }
let legacyLink: Awaited<ReturnType<typeof linkCase>>
let legacyOrphan: Awaited<ReturnType<typeof visibilityCase>>
beforeAll(async () => {
  await db.exec(readFileSync('supabase/ci/incoming-fixture.sql', 'utf8'))
  const dir = 'supabase/migrations/'
  for (const file of readdirSync(dir)
    .filter((n) => n.endsWith('.sql') && Number(n.slice(0, 3)) <= 90)
    .sort()) {
    await db.exec(readFileSync(dir + file, 'utf8'))
  }
  const old = await account()
  const p = await pipeline(old.a, old.u)
  legacyStage = await value(
    `update pipeline_stages set position=3, name='Alterada' where pipeline_id='${p}' returning id`
  )
  await db.exec(`insert into pipeline_stages(pipeline_id,name,position) values ('${p}','Normal',0)`)
  await db.exec(readFileSync(dir + '091_protect_incoming_stage.sql', 'utf8'))
  await db.exec(readFileSync(dir + '092_incoming_analysis.sql', 'utf8'))
  await db.exec(readFileSync(dir + '093_incoming_rejection_history.sql', 'utf8'))
  await db.exec(readFileSync(dir + '094_incoming_candidates.sql', 'utf8'))
  await db.exec(readFileSync(dir + '095_incoming_link.sql', 'utf8'))
  const legacy = await pending()
  legacyContact = await value(`select contact_id from deals where id='${legacy.deal}'`)
  await db.exec(readFileSync(dir + '096_incoming_contact_visibility.sql', 'utf8'))
  pendingBefore097 = await pending()
  await db.exec(readFileSync(dir + '097_incoming_accept_identity.sql', 'utf8'))
  // Massas sintéticas da especificação anterior: a 099 preserva estes
  // ciclos sem prova, porém jamais reconstrói predecessor por inferência.
  const multi = await multiple()
  await multi.send()
  const a = await multi.analysisId()
  await asUser(multi.u, async () => { await choose(a, multi.deal) })
  const next = await ingest(multi, 'whatsapp', undefined, 'another')
  const other = await value(`insert into incoming_analyses(account_id,conversation_id,cycle,
    origin_channel,origin_message_id,duplicate,multiple_open)
    select account_id,conversation_id,2,origin_channel,'${next.message_id}',true,true
    from incoming_analyses where id='${a}' returning id`)
  legacyMultiple = { o: multi, a, other }
  legacyLink = await linkCase(false, false)
  await legacyLink.source.send('second')
  await db.exec(`insert into incoming_analyses(account_id,conversation_id,cycle,origin_channel,origin_message_id,duplicate)
    select '${legacyLink.a}','${legacyLink.source.v}',2,'whatsapp',id,true from messages
    where conversation_id='${legacyLink.source.v}' and message_id='second'`)
  legacyOrphan = await visibilityCase()
  await db.exec(`delete from incoming_analyses where id='${legacyOrphan.analysis}'`)

  for (const file of readdirSync(dir)
    .filter((n) => n.endsWith('.sql') && Number(n.slice(0, 3)) >= 98 && Number(n.slice(0, 3)) <= 102)
    .sort()) {
    await db.exec(readFileSync(dir + file, 'utf8'))
  }
}, 90000)
afterAll(async () => {
  await db.close()
})

async function account() {
  const u = id()
  await db.exec(`insert into auth.users(id,email) values ('${u}','${u}@example.invalid')`)
  const a = await value(`select account_id from profiles where user_id='${u}'`)
  return { a, u }
}

async function chat({ a, u }: Awaited<ReturnType<typeof account>>, channel = 'whatsapp') {
  const c = id(),
    v = id()
  await db.exec(`
    insert into contacts(id,account_id,user_id,phone,name) values ('${c}','${a}','${u}','','Teste');
    insert into conversations(id,account_id,user_id,contact_id,channel) values ('${v}','${a}','${u}','${c}','${channel}');`)
  const send = (mid: string) =>
    db.exec(`insert into messages(conversation_id,sender_type,message_id,inbound_channel)
    values ('${v}','customer','${mid}','${channel}') on conflict(conversation_id,message_id) do nothing`)
  const count = () => value(`select count(*) from deals where contact_id='${c}'`)
  const funnel = () => value(`select pipeline_id from deals where contact_id='${c}'`)
  return { c, v, send, count, funnel }
}

async function pipeline(a: string, u: string) {
  return value(
    `insert into pipelines(account_id,user_id,name) values ('${a}','${u}','Vendas') returning id`
  )
}

test('RF-KOM-001-T01 primeira mensagem abre negócio com origem, contato e conversa', async () => {
  const owner = await account()
  const { c, v, send } = await chat(owner)
  await send('wa1')
  expect(
    await value(`select count(*) from deals d join pipeline_stages s on s.id=d.stage_id
    where d.contact_id='${c}' and d.conversation_id='${v}' and d.status='open'
    and d.inbound_message_id=(select id from messages where conversation_id='${v}')
    and d.account_id='${owner.a}' and d.inbound_channel='whatsapp' and s.kind='incoming'
    and s.position=0 and s.name='Entrada'`)
  ).toBe(1)
})

test('RF-KOM-001-T02 reutiliza contato cadastrado e não reabre negócio perdido', async () => {
  const owner = await account()
  const { c, send, count } = await chat(owner)
  const p = await pipeline(owner.a, owner.u)
  await db.exec(`insert into deals(user_id,account_id,pipeline_id,stage_id,contact_id,title,status)
    select '${owner.u}','${owner.a}','${p}',id,'${c}','Anterior','lost' from pipeline_stages where pipeline_id='${p}'`)
  await send('wa2')
  expect(await count()).toBe(2)
  expect(await value(`select count(*) from deals where contact_id='${c}' and status='open'`)).toBe(1)
  expect(await value(`select count(*) from contacts where account_id='${owner.a}'`)).toBe(1)
})

test('RF-KOM-001-T03 reutiliza negócio aberto sem mudar etapa, valor ou responsável', async () => {
  const owner = await account()
  const { c, v, send, count } = await chat(owner)
  const p = await pipeline(owner.a, owner.u)
  const s = await value(
    `insert into pipeline_stages(pipeline_id,name,position) values ('${p}','Proposta',1) returning id`
  )
  const who = await value(`select id from profiles where user_id='${owner.u}'`)
  const d =
    await value(`insert into deals(user_id,account_id,pipeline_id,stage_id,contact_id,title,value,assigned_to)
    values ('${owner.u}','${owner.a}','${p}','${s}','${c}','Pedido',200,'${who}') returning id`)
  await send('wa3')
  expect(await count()).toBe(1)
  expect(
    await value(`select count(*) from deals where id='${d}' and conversation_id='${v}' and stage_id='${s}'
    and value=200 and assigned_to='${who}' and title='Pedido'`)
  ).toBe(1)
})

test('RF-KOM-001-T04 reentrega do webhook é sem efeito', async () => {
  const { send, count, v } = await chat(await account())
  await send('same')
  await send('same')
  expect(await count()).toBe(1)
  expect(await value(`select count(*) from messages where conversation_id='${v}'`)).toBe(1)
})

test('RF-KOM-001-T05 duas mensagens distintas, um negócio e um evento de etapa', async () => {
  const { send, count, v } = await chat(await account())
  await Promise.all([send('a'), send('b')])
  expect(await count()).toBe(1)
  expect(await value(`select count(*) from messages where conversation_id='${v}'`)).toBe(2)
  expect(await value(`select count(*) from deal_stage_events where conversation_id='${v}'`)).toBe(1)
})

test('RF-KOM-001-T06 respeita funil configurado e rejeita funil de outra conta', async () => {
  const owner = await account(),
    other = await account()
  await pipeline(owner.a, owner.u)
  const p = await pipeline(owner.a, owner.u),
    foreign = await pipeline(other.a, other.u)
  await db.exec(`insert into whatsapp_config(account_id,user_id,phone_number_id,access_token,incoming_pipeline_id)
    values ('${owner.a}','${owner.u}','test-wa','dummy','${p}')`)
  await expect(
    db.exec(`update whatsapp_config set incoming_pipeline_id='${foreign}' where account_id='${owner.a}'`)
  ).rejects.toMatchObject({ code: '23503' })
  const { send, funnel } = await chat(owner)
  await send('wa6')
  expect(await funnel()).toBe(p)
})

test('RF-KOM-001-T07 primeiro funil da conta e inicialização única quando ausente', async () => {
  const owner = await account()
  const one = await chat(owner),
    two = await chat(owner)
  await Promise.all([one.send('first'), two.send('second')])
  const p = await one.funnel()
  expect(await two.funnel()).toBe(p)
  expect(await value(`select count(*) from pipelines where account_id='${owner.a}'`)).toBe(1)
  expect(
    await value(`select count(*) from pipeline_stages where pipeline_id='${p}' and kind='normal'`)
  ).toBe(5)
  await pipeline(owner.a, owner.u)
  const third = await chat(owner)
  await third.send('third')
  expect(await third.funnel()).toBe(p)
})

test('RF-KOM-001-T08 Instagram usa o funil do canal', async () => {
  const owner = await account()
  await pipeline(owner.a, owner.u)
  const p = await pipeline(owner.a, owner.u)
  await db.exec(`insert into instagram_config(account_id,ig_user_id,access_token,incoming_pipeline_id)
    values ('${owner.a}','ig-test','dummy','${p}')`)
  const { send, funnel } = await chat(owner, 'instagram')
  await send('ig1')
  expect(await funnel()).toBe(p)
})

async function webchat() {
  const owner = await account()
  await pipeline(owner.a, owner.u)
  const p = await pipeline(owner.a, owner.u)
  const thread = await chat(owner, 'webchat'),
    site = id(),
    session = id()
  await db.exec(`insert into site_channels(account_id,id,name,public_key,incoming_pipeline_id)
    values ('${owner.a}','${site}','Site','${id()}','${p}');
    insert into webchat_sessions(id,account_id,site_channel_id,contact_id,conversation_id,token_hash)
    values ('${session}','${owner.a}','${site}','${thread.c}','${thread.v}','${id()}')`)
  return { thread, session, p }
}
test('RF-KOM-001-T09 chat utiliza o funil do site correto', async () => {
  const { thread, session, p } = await webchat()
  await thread.send(`webchat_${session}_client1`)
  expect(await thread.funnel()).toBe(p)
})
test('RF-KOM-001-T10 abrir chat sem mensagem não cria negócio', async () => {
  expect(await (await webchat()).thread.count()).toBe(0)
})
test('RF-KOM-001-T11 falha reverte mensagem e marca de processamento, permitindo reenvio', async () => {
  const { send, v, count } = await chat(await account())
  await db.exec('alter table deals add constraint fail_once check (false) not valid')
  try {
    await expect(send('retry')).rejects.toMatchObject({ code: '23514' })
    expect(await value(`select count(*) from messages where conversation_id='${v}'`)).toBe(0)
    expect(await value(`select lead_inbound_at from conversations where id='${v}'`)).toBeNull()
  } finally {
    await db.exec('alter table deals drop constraint fail_once')
  }
  await send('retry')
  expect(await count()).toBe(1)
})
test('RF-KOM-001-T12 entrega, leitura e saída do agente não criam negócio', async () => {
  const { v, count } = await chat(await account())
  await db.exec(`insert into messages(conversation_id,sender_type,status) values ('${v}','agent','delivered');
    update messages set status='read' where conversation_id='${v}'`)
  expect(await count()).toBe(0)
})
test('RF-KOM-001-T13 formulário de Marketing mantém seu próprio negócio', async () => {
  const { a, u } = await account(),
    site = id(),
    domain = id(),
    asset = id()
  const p = await pipeline(a, u)
  const stage = await value(
    `insert into pipeline_stages(pipeline_id,name,position) values ('${p}','Marketing',1) returning id`
  )
  await db.exec(`insert into site_channels(account_id,id,name,public_key) values ('${a}','${site}','Loja','${id()}');
    insert into mkt_domains(id,account_id,host,purpose,status,diagnostics,checked_at) values ('${domain}','${a}','news.example.invalid','email','verified','{}',now());
    insert into mkt_assets(id,account_id,kind,revision,status,domain_id,site_channel_id,slug,blocks,family_id,settings)
    values ('${asset}','${a}','form',1,'draft','${domain}','${site}','teste','{}',gen_random_uuid(),'{"title":"Oferta","pipeline":"${p}","stage":"${stage}"}');
    select mkt_publish('${a}','${asset}','${u}');
    select mkt_capture('${a}','${site}','${asset}','${id()}','digest','{"email":"customer@example.invalid","summary":"Pedido","fields":{},"address":{},"consent":{}}');`)
  expect(await value(`select count(*) from deals where account_id='${a}'`)).toBe(1)
  expect(await value(`select stage_id from deals where account_id='${a}'`)).toBe(stage)
})

// RF-KOM-002. Só a sessão HTTP é simulada. A RPC usa as migrations reais.
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

type Owner = Awaited<ReturnType<typeof account>>

async function ingest(
  { a, u }: Owner,
  source = 'whatsapp',
  identity = { phone: '5550001', name: 'Ana' } as Record<string, string>,
  mid = 'first',
  parent?: string,
  inboundTime?: { inbound_time_status: 'valid'; inbound_time_source: 'provider'; inbound_occurred_at: string }
) {
  const message = {
    inbound_channel: source,
    message_id: mid,
    content_type: 'text',
    content_text: 'Oi',
    parent_id: parent,
    ...inboundTime,
  }
  const { rows } = await db.query<{ result: { message_id: string | null } }>(
    'select ingest_chat_message($1,$2,$3,$4) as result',
    [a, u, identity, message]
  )
  return rows[0].result
}

async function pending() {
  const owner = await account()
  await ingest(owner)
  const deal = await value(`select id from deals where account_id='${owner.a}'`)
  return { ...owner, deal }
}

async function sessionFor({ a, u }: Owner) {
  const role = await value(`select account_role from profiles where user_id='${u}'`)
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: u } } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'profiles' ? { account_id: a, account_role: role } : { id: a, name: 'Test' },
          }),
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, string>) => {
      expect(['decide_incoming', 'set_incoming_enabled', 'link_incoming']).toContain(fn)
      await db.exec(`set request.jwt.claim.sub='${u}'; set role authenticated`)
      try {
        const { rows } =
          fn === 'link_incoming'
            ? await db.query<{ result: unknown }>(
                'select link_incoming($1,$2,$3,$4,$5,$6,$7,$8) as result',
                [
                  args.p_account,
                  args.p_chat,
                  args.p_analysis,
                  args.p_deal,
                  args.p_version,
                  args.p_source,
                  args.p_destination,
                  args.p_confirm,
                ]
              )
            : fn === 'set_incoming_enabled'
              ? await db.query<{ result: unknown }>(
                  'select set_incoming_enabled($1,$2,$3) as result',
                  [args.p_account, args.p_pipeline, args.p_enabled]
                )
              : await db.query<{ result: unknown }>('select decide_incoming($1,$2,$3) as result', [
                  args.p_account,
                  args.p_deal,
                  args.p_action,
                ])
        return { data: rows[0].result }
      } catch (error) {
        return { error }
      } finally {
        await db.exec('reset role; reset request.jwt.claim.sub')
      }
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>)
}

async function decide(owner: Owner, deal: string, action: string) {
  await sessionFor(owner)
  return POST(
    new Request('http://localhost/api/deals/' + deal + '/incoming', {
      method: 'POST',
      body: JSON.stringify({ action, account_id: id() }),
    }),
    { params: Promise.resolve({ id: deal }) }
  )
}

test('RF-KOM-002-T01 agente aceita no mesmo funil preservando ID, contato, conversa e eventos', async () => {
  const o = await pending()
  await db.exec(`update profiles set account_role='agent' where user_id='${o.u}'`)
  const original = (
    await db.query<Record<string, string>>(
      `select id,pipeline_id,contact_id,conversation_id from deals where id='${o.deal}'`
    )
  ).rows[0]
  const target = await value(
    `select id from pipeline_stages where pipeline_id='${original.pipeline_id}' and kind='normal' order by position,id limit 1`
  )
  const res = await decide(o, o.deal, 'accept')
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ ...original, stage_id: target })
  expect(await value(`select count(*) from deal_stage_events where deal_id='${o.deal}'`)).toBe(2)
})

test('RF-KOM-002-T02 recusa remove apenas o negócio, preserva conversa e mensagens', async () => {
  const o = await pending()
  await ingest(o, 'whatsapp', undefined, 'second', 'first')
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  expect(await value(`select count(*) from deals where id='${o.deal}'`)).toBe(0)
  expect(
    await value(`select count(*) from contacts c join conversations v on v.contact_id=c.id
    join messages m on m.conversation_id=v.id where c.account_id='${o.a}'`)
  ).toBe(2)
})

test('RF-KOM-002-T03 a decisão perdedora recebe 409 em ambas as ordens', async () => {
  for (const action of ['accept', 'reject']) {
    const o = await pending()
    expect((await decide(o, o.deal, action)).status).toBe(action === 'accept' ? 200 : 204)
    for (const retry of ['reject', 'accept']) expect((await decide(o, o.deal, retry)).status).toBe(409)
    expect(await value(`select action from incoming_decisions where deal_id='${o.deal}'`)).toBe(action)
  }
})

test('RF-KOM-002-T04 fora da Entrada ou sem etapa normal retorna 409 sem excluir', async () => {
  const o = await pending()
  await db.exec(
    `delete from pipeline_stages where kind='normal' and pipeline_id=(select pipeline_id from deals where id='${o.deal}')`
  )
  expect((await decide(o, o.deal, 'accept')).status).toBe(409)
  await db.exec(
    `with destination as (
      insert into pipeline_stages(pipeline_id,name)
        select pipeline_id,'Normal' from deals where id='${o.deal}' returning id
    ) update deals set stage_id=destination.id from destination where deals.id='${o.deal}'`
  )
  expect((await decide(o, o.deal, 'reject')).status).toBe(409)
  expect(await value(`select count(*) from deals where id='${o.deal}'`)).toBe(1)
})

test('RF-KOM-002-T05 conta B não opera A por HTTP nem por RPC direta', async () => {
  const a = await pending(),
    b = await account()
  for (const action of ['accept', 'reject']) expect((await decide(b, a.deal, action)).status).toBe(404)
  await db.exec(`set request.jwt.claim.sub='${b.u}'; set role authenticated`)
  try {
    for (const action of ['accept', 'reject'])
      await expect(
        value(`select decide_incoming('${a.a}','${a.deal}','${action}')`)
      ).rejects.toMatchObject({ code: '42501' })
    await expect(value('select * from incoming_decisions')).rejects.toMatchObject({ code: '42501' })
    await expect(value(`select ingest_chat_message('${a.a}','${a.u}','{}','{}')`)).rejects.toMatchObject(
      { code: '42501' }
    )
  } finally {
    await db.exec('reset role; reset request.jwt.claim.sub')
  }
  expect((await decide(a, a.deal, 'accept')).status).toBe(200)
})

test('RF-KOM-002-T06 viewer e conta somente leitura recebem 403', async () => {
  const o = await pending()
  await db.exec(`update profiles set account_role='viewer' where user_id='${o.u}'`)
  for (const action of ['accept', 'reject']) expect((await decide(o, o.deal, action)).status).toBe(403)
  await db.exec(`set request.jwt.claim.sub='${o.u}'; set role authenticated`)
  try {
    await expect(value(`select decide_incoming('${o.a}','${o.deal}','accept')`)).rejects.toMatchObject({
      code: '42501',
    })
  } finally {
    await db.exec('reset role; reset request.jwt.claim.sub')
  }
  await db.exec(`update profiles set account_role='agent' where user_id='${o.u}';
    update accounts set plan_status='trialing', trial_ends_at=now()-interval '1 day' where id='${o.a}'`)
  expect((await decide(o, o.deal, 'reject')).status).toBe(403)
})

test('RF-KOM-002-T07 ação inválida ou ID inválido recebe 422 sem mutação', async () => {
  const o = await pending()
  expect((await decide(o, o.deal, 'link')).status).toBe(422)
  expect((await decide(o, 'invalid', 'accept')).status).toBe(422)
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
})

test('RF-KOM-002-T08 falha no negócio reverte as quatro gravações nos três canais e permite retry', async () => {
  for (const source of ['whatsapp', 'instagram', 'webchat']) {
    const o = await account(),
      site = id(),
      session = id()
    const identity: Record<string, string> =
      source === 'whatsapp'
        ? { phone: '555', name: 'Ana' }
        : source === 'instagram'
          ? { instagram_user_id: 'ig', name: 'Ana' }
          : { session_id: session, site_id: site }
    if (source === 'webchat')
      await db.exec(`insert into site_channels(id,account_id,name,public_key) values('${site}','${o.a}','Loja','${id()}');
      insert into webchat_sessions(id,account_id,site_channel_id,token_hash,visitor_name) values('${session}','${o.a}','${site}','${id()}','Ana')`)
    const send = () => ingest(o, source, identity, 'webchat_' + session + '_first')
    const before = await value('select count(*) from messages')
    await db.exec('alter table deals add constraint fail_creation check(false) not valid')
    try {
      await expect(send()).rejects.toMatchObject({ code: '23514' })
      for (const table of ['contacts', 'conversations', 'deals', 'pipelines'])
        expect(await value(`select count(*) from ${table} where account_id='${o.a}'`)).toBe(0)
      expect(await value('select count(*) from messages')).toBe(before)
      if (source === 'webchat')
        expect(await value(`select contact_id from webchat_sessions where id='${session}'`)).toBeNull()
    } finally {
      await db.exec('alter table deals drop constraint fail_creation')
    }
    expect((await send()).message_id).toBeTruthy()
    expect(await value(`select count(*) from deals where account_id='${o.a}'`)).toBe(1)
  }
})

test('RF-KOM-002-T09 falha preserva contato existente e reverte atualização da identidade', async () => {
  const o = await account(),
    c = id()
  await db.exec(`insert into contacts(id,user_id,account_id,name,phone) values('${c}','${o.u}','${o.a}','Original','123');
    alter table deals add constraint fail_existing check(false) not valid`)
  try {
    await expect(
      db.query(`select ingest_chat_message($1,$2,$3,$4)`, [
        o.a,
        o.u,
        { id: c, patch: { name: 'Novo' } },
        { inbound_channel: 'whatsapp', message_id: 'fail', content_type: 'text' },
      ])
    ).rejects.toMatchObject({ code: '23514' })
    expect(await value(`select name from contacts where id='${c}'`)).toBe('Original')
    expect(await value(`select count(*) from conversations where contact_id='${c}'`)).toBe(0)
  } finally {
    await db.exec('alter table deals drop constraint fail_existing')
  }
})

test('RF-KOM-002-T10 reentrega idempotente, resposta e origem preservadas', async () => {
  const o = await account()
  const first = await ingest(o)
  expect((await ingest(o)).message_id).toBeNull()
  await db.exec(`update contacts set referral_source='{"source_type":"post"}' where account_id='${o.a}'`)
  const second = await ingest(o, 'whatsapp', undefined, 'second', 'first')
  expect(
    await value(
      `select reply_to_message_id from messages where id='${second.message_id}' and status='delivered' and sender_type='customer'`
    )
  ).toBe(first.message_id)
  expect(
    await value(`select referral_source->>'source_type' from contacts where account_id='${o.a}'`)
  ).toBe('post')
  expect(await value(`select count(*) from deals where account_id='${o.a}'`)).toBe(1)
})

async function toggle(owner: Owner, pipelineId: string, enabled: unknown) {
  await sessionFor(owner)
  return PATCH(
    new Request('http://localhost/api/pipelines/' + pipelineId + '/incoming', {
      method: 'PATCH',
      body: JSON.stringify({ enabled, account_id: id() }),
    }),
    { params: Promise.resolve({ id: pipelineId }) }
  )
}

async function configured() {
  const owner = await account()
  const p = await value(`select ensure_first_pipeline('${owner.a}')`)
  const entry = await value(
    `select id from pipeline_stages where pipeline_id='${p}' and kind='incoming'`
  )
  return { ...owner, p, entry }
}

async function asUser(user: string, run: () => Promise<void>) {
  await db.exec(`set request.jwt.claim.sub='${user}'; set role authenticated`)
  try {
    await run()
  } finally {
    await db.exec('reset role; reset request.jwt.claim.sub')
  }
}

test('RF-KOM-002a-T01 protege a Entrada ativa e inativa, inclusive em funil anterior à 091', async () => {
  expect(
    await value(`select count(*) from pipeline_stages where id='${legacyStage}'
    and kind='incoming' and name='Entrada' and position=0 and incoming_enabled`)
  ).toBe(1)
  const o = await configured()
  for (const enabled of [true, false]) {
    expect((await toggle(o, o.p, enabled)).status).toBe(200)
    await asUser(o.u, async () => {
      for (const change of [
        "name='Outro'",
        'position=2',
        "kind='normal',position=1",
        'id=gen_random_uuid()',
      ]) {
        await expect(
          db.exec(`update pipeline_stages set ${change} where id='${o.entry}'`)
        ).rejects.toMatchObject({ code: '23514' })
      }
      await expect(db.exec(`delete from pipeline_stages where id='${o.entry}'`)).rejects.toMatchObject({
        code: '23514',
      })
      await expect(
        db.exec(`insert into pipeline_stages(pipeline_id,name,position,kind)
        values ('${o.p}','Entrada',0,'incoming')`)
      ).rejects.toMatchObject({ code: '23505' })
      await expect(
        db.exec(`insert into pipeline_stages(pipeline_id,name) values ('${o.p}',' entrada ')`)
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        db.exec(`update pipeline_stages set position=0 where pipeline_id='${o.p}' and kind='normal'`)
      ).rejects.toMatchObject({ code: '23514' })
    })
  }
})

test('RF-KOM-002a-T02 apenas administrador ou proprietário pode alternar via PATCH e SQL', async () => {
  const o = await configured()
  expect((await toggle(o, o.p, 'false')).status).toBe(422)
  for (const role of ['viewer', 'agent', 'admin']) {
    await db.exec(`update profiles set account_role='${role}' where user_id='${o.u}'`)
    const res = await toggle(o, o.p, false)
    if (role === 'admin') {
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ id: o.entry, enabled: false, position: 0 })
    } else {
      expect(res.status).toBe(403)
      await asUser(o.u, async () => {
        await expect(
          value(`select set_incoming_enabled('${o.a}','${o.p}',false)`)
        ).rejects.toMatchObject({ code: '42501' })
        expect(
          (
            await db.query(
              `update pipeline_stages set incoming_enabled=false where id='${o.entry}' returning id`
            )
          ).rows
        ).toHaveLength(0)
      })
    }
  }
  await db.exec(
    `update accounts set plan_status='trialing',trial_ends_at=now()-interval '1 day' where id='${o.a}'`
  )
  expect((await toggle(o, o.p, true)).status).toBe(403)
})

test('RF-KOM-002a-T03 RF-KOM-001b nos três canais com contato visível e evento só na etapa normal', async () => {
  const o = await configured()
  const target = await value(`select id from pipeline_stages where pipeline_id='${o.p}' and position=1`)
  expect((await toggle(o, o.p, false)).status).toBe(200)
  await ingest(o)
  await ingest(o, 'instagram', { instagram_user_id: 'ig-test', name: 'Ana' })
  const site = id(),
    session = id()
  await db.exec(`insert into site_channels(id,account_id,name,public_key) values('${site}','${o.a}','Loja','${id()}');
    insert into webchat_sessions(id,account_id,site_channel_id,token_hash,visitor_name)
    values('${session}','${o.a}','${site}','${id()}','Lia')`)
  await ingest(o, 'webchat', { session_id: session, site_id: site }, 'webchat_' + session + '_first')
  await asUser(o.u, async () => {
    expect(
      await value(`select count(distinct c.id) from contacts c join deals d on d.contact_id=c.id
      where c.account_id='${o.a}' and d.pipeline_id='${o.p}' and d.stage_id='${target}'`)
    ).toBe(3)
  })
  expect(
    await value(
      `select count(*) from deal_stage_events where account_id='${o.a}' and stage_id='${target}'`
    )
  ).toBe(3)
  expect(
    await value(
      `select count(*) from deal_stage_events where account_id='${o.a}' and stage_id='${o.entry}'`
    )
  ).toBe(0)
})

test('RF-KOM-002a-T04 reativação conserva ID e posição zero e só recebe novos leads', async () => {
  const o = await configured()
  expect((await toggle(o, o.p, false)).status).toBe(200)
  await ingest(o)
  const response = await toggle(o, o.p, true)
  expect(await response.json()).toMatchObject({ id: o.entry, enabled: true, position: 0 })
  await ingest(o, 'whatsapp', { name: 'Novo', phone: '55588' }, 'new')
  expect(
    await value(
      `select phone from contacts c join deals d on c.id=d.contact_id where d.stage_id='${o.entry}'`
    )
  ).toBe('55588')
  expect(
    await value(`select count(*) from deals where pipeline_id='${o.p}' and stage_id<>'${o.entry}'`)
  ).toBe(1)
})

test('RF-KOM-002a-T05 desativação mantém cartão pendente, histórico e decisão disponíveis', async () => {
  const o = await configured()
  await ingest(o)
  const snapshot = () => value(`select to_jsonb(d)::text from deals d where stage_id='${o.entry}'`)
  const before = await snapshot()
  expect((await toggle(o, o.p, false)).status).toBe(200)
  expect(await snapshot()).toBe(before)
  expect(
    await value(`select count(*) from messages m join deals d on d.conversation_id=m.conversation_id
    where d.stage_id='${o.entry}'`)
  ).toBe(1)
  expect((await decide(o, JSON.parse(before).id, 'accept')).status).toBe(200)
})

test('RF-KOM-002a-T06 isola contas e exige destino normal ao desativar', async () => {
  const o = await configured(),
    b = await configured()
  expect((await toggle(b, o.p, false)).status).toBe(404)
  await asUser(b.u, async () => {
    expect((await db.query(`select * from pipeline_stages where id='${o.entry}'`)).rows).toHaveLength(0)
    await expect(value(`select set_incoming_enabled('${o.a}','${o.p}',false)`)).rejects.toMatchObject({
      code: '42501',
    })
    expect(
      (
        await db.query(
          `update pipeline_stages set incoming_enabled=false where id='${o.entry}' returning id`
        )
      ).rows
    ).toHaveLength(0)
  })
  expect(await value(`select incoming_enabled from pipeline_stages where id='${o.entry}'`)).toBe(true)
  const empty = await pipeline(o.a, o.u)
  expect((await toggle(o, empty, false)).status).toBe(409)
  expect((await toggle(o, o.p, false)).status).toBe(200)
  await expect(
    db.exec(`delete from pipeline_stages where pipeline_id='${o.p}' and kind='normal'`)
  ).rejects.toMatchObject({ code: '23514' })
  await db.exec(`delete from pipelines where id='${o.p}'`)
  expect(await value(`select count(*) from pipeline_stages where pipeline_id='${o.p}'`)).toBe(0)
})

async function commercial(stage = 'normal', status = 'open') {
  const o = await configured()
  const c = await value(`insert into contacts(account_id,user_id,phone,name)
    values ('${o.a}','${o.u}','5550001','Ana') returning id`)
  const s = await value(`select id from pipeline_stages where pipeline_id='${o.p}'
    and kind='${stage}' order by position limit 1`)
  const deal =
    await value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title,value,assigned_to,status)
    select '${o.a}','${o.u}','${o.p}','${s}','${c}','Pedido',200,id,'${status}' from profiles
    where user_id='${o.u}' returning id`)
  const analysis = `from incoming_analyses where account_id='${o.a}'`
  return { ...o, c, s, deal, analysis }
}

test('RF-KOM-001a-T01 primeiro ingresso referencia o único aberto normal sem alterar o histórico', async () => {
  const o = await commercial()
  const before = async () =>
    value(`select row(id,contact_id,stage_id,pipeline_id,title,value,assigned_to,status)::text
    from deals where id='${o.deal}'`)
  const original = await before()
  const events = `select count(*) from deal_stage_events where account_id='${o.a}'`
  const n = await value(events)
  const first = await ingest(o)
  expect(
    await value(`select count(*) ${o.analysis} and duplicate and target_deal_id='${o.deal}'
    and provisional_deal_id is null and cycle=1 and origin_message_id='${first.message_id}'
    and origin_channel='whatsapp'`)
  ).toBe(1)
  expect(await value(`select count(*) from deals where account_id='${o.a}'`)).toBe(1)
  expect(await before()).toBe(original)
  expect(await value(events)).toBe(n)
})

test('RF-KOM-001a-T02 conversa preexistente com histórico sem ingresso processado', async () => {
  const o = await commercial()
  const v = await value(`insert into conversations(account_id,user_id,contact_id)
    values ('${o.a}','${o.u}','${o.c}') returning id`)
  await db.exec(`insert into messages(conversation_id,sender_type,content_text) values ('${v}','agent','Anterior');
    update deals set conversation_id='${v}' where id='${o.deal}'`)
  await ingest(o)
  expect(await value(`select conversation_id ${o.analysis} and duplicate`)).toBe(v)
  expect(await value(`select count(*) from messages where conversation_id='${v}'`)).toBe(2)
})

for (const [testId, scenario] of [
  ['T03', 'reentrega'],
  ['T04', 'continuação'],
  ['T05', 'mudança de canal'],
  ['T06', 'reabertura'],
]) {
  test(`RF-KOM-001a-${testId} ${scenario} não repete análise`, async () => {
    const o = await commercial()
    const first = await ingest(o)
    if (testId === 'T06') {
      for (const status of ['closed', 'open'])
        await db.exec(`update conversations set status='${status}' where account_id='${o.a}'`)
    }
    if (testId === 'T05') {
      await db.exec(`insert into messages(conversation_id,sender_type,inbound_channel,message_id)
        select id,'customer','instagram','ig' from conversations where account_id='${o.a}'`)
    } else {
      const next = await ingest(o, 'whatsapp', undefined, testId === 'T03' ? 'first' : 'second')
      expect(next.message_id === null).toBe(testId === 'T03')
    }
    expect(await value(`select count(*) ${o.analysis}`)).toBe(1)
    expect(await value(`select origin_message_id ${o.analysis}`)).toBe(first.message_id)
  })
}

test('RF-KOM-001a-T07 mensagem não elegível após recusa não inicia novo ciclo', async () => {
  const o = await pending()
  const query = `from incoming_analyses where account_id='${o.a}'`
  expect(
    await value(`select provisional_deal_id ${query} and not duplicate and target_deal_id is null`)
  ).toBe(o.deal)
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  const cutoff = await value(`select effective_rejected_at::text from incoming_decisions where deal_id='${o.deal}'`)
  await ingest(o, 'whatsapp', undefined, 'later', undefined, {
    inbound_time_status: 'valid',
    inbound_time_source: 'provider',
    inbound_occurred_at: cutoff,
  })
  expect(await value(`select count(*) ${query}`)).toBe(1)
  expect(await value(`select count(*) from deals where account_id='${o.a}'`)).toBe(0)
})

for (const enabled of [true, false]) {
  test(`RF-KOM-001a-${enabled ? 'T08' : 'T09'} aberto em Entrada ativa=${enabled}`, async () => {
    const o = await commercial('incoming')
    if (!enabled) expect((await toggle(o, o.p, false)).status).toBe(200)
    await ingest(o)
    expect(await value(`select target_deal_id ${o.analysis} and duplicate`)).toBe(o.deal)
    expect(await value(`select stage_id from deals where id='${o.deal}'`)).toBe(o.entry)
    expect(await value(`select count(*) from deals where account_id='${o.a}'`)).toBe(1)
  })
}
for (const status of ['won', 'lost']) {
  test(`RF-KOM-001a-${status === 'won' ? 'T10' : 'T11'} ${status} não é duplicidade`, async () => {
    const o = await commercial('normal', status)
    await ingest(o)
    expect(
      await value(`select count(*) ${o.analysis} and not duplicate and provisional_deal_id is not null
      and target_deal_id is null`)
    ).toBe(1)
    expect(await value(`select status from deals where id='${o.deal}'`)).toBe(status)
  })
}

test('RF-KOM-001a-T12 falha na análise reverte ingresso, vínculo e mensagem e permite nova tentativa', async () => {
  const o = await commercial()
  await db.exec('alter table incoming_analyses add constraint fail_analysis check(false) not valid')
  try {
    await expect(ingest(o)).rejects.toMatchObject({ code: '23514' })
    expect(await value(`select count(*) from conversations where account_id='${o.a}'`)).toBe(0)
    expect(await value(`select conversation_id from deals where id='${o.deal}'`)).toBeNull()
  } finally {
    await db.exec('alter table incoming_analyses drop constraint fail_analysis')
  }
  await ingest(o)
  expect(await value(`select count(*) ${o.analysis}`)).toBe(1)
})

test('RF-KOM-001a-T13 RLS, papéis de leitura e referências compostas entre contas', async () => {
  const a = await commercial(),
    b = await commercial()
  await ingest(a)
  await ingest(b)
  for (const role of ['agent', 'viewer', 'admin']) {
    await db.exec(`update profiles set account_role='${role}' where user_id='${b.u}'`)
    await asUser(b.u, async () => {
      expect(await value(`select count(*) ${a.analysis}`)).toBe(0)
      expect(await value(`select count(*) ${b.analysis}`)).toBe(1)
      for (const sql of [
        'delete from incoming_analyses',
        'update incoming_analyses set duplicate=false',
        'insert into incoming_analyses default values',
      ])
        await expect(db.exec(sql)).rejects.toMatchObject({ code: '42501' })
    })
  }
  await expect(
    db.exec(`update incoming_analyses set target_deal_id='${a.deal}' where account_id='${b.a}'`)
  ).rejects.toMatchObject({ code: '23503' })
})

async function rejectionHistory(a: string) {
  return (
    await db.query(
      `select i.conversation_id, i.cycle, d.deal_id from incoming_analyses i
     join incoming_decisions d on d.account_id=i.account_id and d.deal_id=i.rejected_deal_id
     where i.account_id=$1 and i.provisional_deal_id is null and d.action='reject'
     order by i.cycle, i.conversation_id`,
      [a]
    )
  ).rows
}

test('RF-KOM-001a-T15 recusa apaga o negócio, mantém identidade, contato, conversa e mensagens', async () => {
  const o = await pending()
  await ingest(o, 'whatsapp', undefined, 'second')
  const v = await value(`select conversation_id from deals where id='${o.deal}'`)
  const snapshot = () =>
    value(`select jsonb_agg(jsonb_build_array(c.id,v.id,m.id,m.content_text) order by m.id)
    from contacts c join conversations v on v.contact_id=c.id join messages m on m.conversation_id=v.id
    where v.id='${v}'`)
  const before = await snapshot()
  expect(before).toHaveLength(2)
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  expect(await value(`select count(*) from deals where id='${o.deal}'`)).toBe(0)
  expect(await snapshot()).toEqual(before)
  expect((await decide(o, o.deal, 'reject')).status).toBe(409)
  expect(await rejectionHistory(o.a)).toEqual([{ conversation_id: v, cycle: 1, deal_id: o.deal }])
})

test('RF-KOM-001a-T16 duas recusas da mesma conta preservam exatamente os pares originais', async () => {
  const o = await pending()
  await ingest(o, 'whatsapp', { phone: '5550002' }, 'other')
  const { rows } = await db.query<{ deal_id: string; conversation_id: string }>(
    'select id as deal_id, conversation_id, 1 as cycle from deals where account_id=$1 order by conversation_id',
    [o.a]
  )
  expect(rows).toHaveLength(2)
  for (const row of rows) expect((await decide(o, row.deal_id, 'reject')).status).toBe(204)
  expect(await rejectionHistory(o.a)).toEqual(rows)
})

test('RF-KOM-001a-T17 outra conta não lê, reatribui nem referencia a recusa', async () => {
  const a = await pending(),
    b = await pending()
  expect((await decide(a, a.deal, 'reject')).status).toBe(204)
  expect((await decide(b, a.deal, 'reject')).status).toBe(404)
  const change = `update incoming_analyses set rejected_deal_id='${a.deal}' where account_id='${b.a}'`
  await asUser(b.u, async () => {
    expect(
      await value(`select count(*) from incoming_analyses where rejected_deal_id='${a.deal}'`)
    ).toBe(0)
    await expect(db.exec(change)).rejects.toMatchObject({ code: '42501' })
  })
  await expect(db.exec(change)).rejects.toMatchObject({ code: '23514' })
  expect(await rejectionHistory(b.a)).toEqual([])
})

test('RF-KOM-001a-T18 identidade histórica imutável e FK para decisão permanente', async () => {
  const o = await pending()
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  for (const change of ['cycle=2', 'conversation_id=gen_random_uuid()', 'rejected_deal_id=null']) {
    await expect(
      db.exec(`update incoming_analyses set ${change} where account_id='${o.a}'`)
    ).rejects.toMatchObject({ code: '23514' })
  }
  await expect(
    db.exec(`update incoming_decisions set action='accept' where deal_id='${o.deal}'`)
  ).rejects.toMatchObject({ code: '23514' })
  await expect(
    db.exec(`delete from incoming_decisions where deal_id='${o.deal}'`)
  ).rejects.toMatchObject({ code: '23503' })
  expect(await rejectionHistory(o.a)).toHaveLength(1)
})

test('RF-KOM-001a-T19 ciclos distintos da mesma conversa mantêm decisões independentes', async () => {
  const o = await pending()
  const v = await value(`select conversation_id from deals where id='${o.deal}'`)
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  await ingest(o, 'whatsapp', undefined, 'later')
  expect(await value(`select count(*) from incoming_analyses where conversation_id='${v}'`)).toBe(1)
  const after = await value(`select (effective_rejected_at+interval '1 second')::text
    from incoming_decisions where deal_id='${o.deal}'`)
  const next = await ingest(o, 'whatsapp', undefined, 'eligible', undefined, {
    inbound_time_status: 'valid',
    inbound_time_source: 'provider',
    inbound_occurred_at: after,
  })
  expect(await value(`select count(*) from incoming_analyses where conversation_id='${v}'`)).toBe(2)
  const deal = await value(`select provisional_deal_id from incoming_analyses
    where conversation_id='${v}' and cycle=2 and origin_message_id='${next.message_id}'`)
  expect((await decide(o, deal, 'reject')).status).toBe(204)
  expect(await rejectionHistory(o.a)).toEqual([
    { conversation_id: v, cycle: 1, deal_id: o.deal },
    { conversation_id: v, cycle: 2, deal_id: deal },
  ])
})

test('RF-KOM-001a-T20 falha na exclusão reverte decisão e histórico, permitindo retry', async () => {
  const o = await pending()
  await db.exec(
    `create table hold_deal (id uuid references deals(id)); insert into hold_deal values ('${o.deal}')`
  )
  try {
    await asUser(o.u, async () => {
      await expect(value(`select decide_incoming('${o.a}','${o.deal}','reject')`)).rejects.toMatchObject(
        { code: '23503' }
      )
    })
    expect(await value(`select count(*) from incoming_decisions where account_id='${o.a}'`)).toBe(0)
    expect(
      await value(
        `select provisional_deal_id from incoming_analyses where account_id='${o.a}' and rejected_deal_id is null`
      )
    ).toBe(o.deal)
  } finally {
    await db.exec('drop table hold_deal')
  }
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  expect(await rejectionHistory(o.a)).toHaveLength(1)
})

async function multiple() {
  const o = await commercial()
  const add = (stage = o.entry) =>
    value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title,value)
    values ('${o.a}','${o.u}','${o.p}','${stage}','${o.c}','Outro',50) returning id`)
  const second = await add()
  const send = () => ingest(o)
  const analysis = () =>
    value(`select id ${o.analysis} and multiple_open and duplicate
    and target_deal_id is null and provisional_deal_id is null and rejected_deal_id is null`)
  return { ...o, add, second, send, analysisId: analysis }
}
async function choices(analysis: string) {
  const { rows } = await db.query<{
    list: { version: number; selected: string | null; live: string | null; candidates: { id: string }[] }
  }>('select incoming_candidates($1) as list', [analysis])
  return rows[0].list
}
const choose = (analysis: string, deal: string, version = 0) =>
  value(`select select_incoming_candidate('${analysis}','${deal}',${version})`)

test('RF-KOM-001c-T01 primeiro ingresso múltiplo sem negócio novo, escolha ou vínculo automático', async () => {
  const o = await multiple()
  const first = await o.send()
  await o.send()
  await ingest(o, 'whatsapp', undefined, 'next')
  expect(await value(`select count(*) ${o.analysis}`)).toBe(1)
  expect(
    await value(`select origin_message_id ${o.analysis} and cycle=1 and origin_channel='whatsapp'`)
  ).toBe(first.message_id)
  const analysis = await o.analysisId()
  expect(
    await value(`select count(*) from deals where account_id='${o.a}' and conversation_id is null`)
  ).toBe(2)
  await asUser(o.u, async () => {
    const list = await choices(analysis)
    expect(list).toMatchObject({ version: 0, selected: null })
    expect(list.candidates.map((d) => d.id).sort()).toEqual([o.deal, o.second].sort())
  })
})

test('RF-KOM-001c-T02 D5 persiste autor e instante sem efeitos comerciais e tolera repetição', async () => {
  const o = await multiple()
  await o.send()
  const a = await o.analysisId()
  const snapshot = () =>
    value(`select jsonb_agg(to_jsonb(d) order by id) from deals d where account_id='${o.a}'`)
  const before = await snapshot()
  const contact = await value(`select to_jsonb(c) from contacts c where id='${o.c}'`)
  await db.exec(`update profiles set account_role='agent' where user_id='${o.u}'`)
  await asUser(o.u, async () => {
    expect(await choose(a, o.second)).toBe(1)
    expect(await choose(a, o.second)).toBe(1)
  })
  await asUser(o.u, async () => {
    expect(await choices(a)).toMatchObject({ selected: o.second, version: 1 })
    expect(
      await value(
        `select count(*) from incoming_selections where analysis_id='${a}' and selected_by='${o.u}' and created_at is not null`
      )
    ).toBe(1)
  })
  expect(await o.analysisId()).toBe(a)
  expect(await snapshot()).toEqual(before)
  expect(await value(`select to_jsonb(c) from contacts c where id='${o.c}'`)).toEqual(contact)
  expect(await value(`select count(*) from incoming_decisions where account_id='${o.a}'`)).toBe(0)
})

test('RF-KOM-001c-T03 D6 Entrada desativada, ganho, perda, zero, um e novos candidatos', async () => {
  const o = await multiple()
  expect((await toggle(o, o.p, false)).status).toBe(200)
  await o.send()
  const a = await o.analysisId()
  expect((await choices(a)).candidates).toHaveLength(2)
  await db.exec(`update deals set status='won' where id='${o.deal}'`)
  expect(await choices(a)).toMatchObject({ candidates: [{ id: o.second }], selected: null })
  await asUser(o.u, async () => {
    await expect(choose(a, o.deal)).rejects.toMatchObject({ code: 'PT409' })
  })
  await db.exec(`update deals set status='lost' where id='${o.second}'`)
  expect(await choices(a)).toMatchObject({ candidates: [], selected: null })
  expect(await o.analysisId()).toBe(a)
  const added = await o.add()
  expect(await choices(a)).toMatchObject({ candidates: [{ id: added }], selected: null })
  await asUser(o.u, async () => {
    expect(await choose(a, added)).toBe(1)
  })
})

test('RF-KOM-001c-T04 escolha obsoleta não substitui outra e exclusão preserva identidade', async () => {
  const o = await multiple()
  await o.send()
  const a = await o.analysisId()
  await asUser(o.u, async () => {
    await choose(a, o.deal)
    await expect(choose(a, o.second)).rejects.toMatchObject({ code: 'PT409' })
    expect(await choose(a, o.second, 1)).toBe(2)
  })
  await db.exec(`delete from deals where id='${o.second}'`)
  expect(await choices(a)).toMatchObject({
    version: 2,
    selected: o.second,
    live: null,
    candidates: [{ id: o.deal }],
  })
  await asUser(o.u, async () => {
    await expect(choose(a, o.second, 2)).rejects.toMatchObject({ code: 'PT409' })
  })
  expect(await value(`select count(*) from incoming_selections where analysis_id='${a}'`)).toBe(2)
})

test('RF-KOM-001c-T05 RLS, conta e contato distintos, viewer, conta sem escrita e FK composta', async () => {
  const a = await multiple(),
    b = await multiple()
  await a.send()
  await b.send()
  const x = await a.analysisId(),
    y = await b.analysisId()
  const stranger = await chat(a)
  const foreign =
    await value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title)
 values ('${a.a}','${a.u}','${a.p}','${a.s}','${stranger.c}','Fora') returning id`)
  await asUser(a.u, async () => {
    await expect(choose(x, foreign)).rejects.toMatchObject({ code: 'PT409' })
    await expect(choose(x, b.deal)).rejects.toMatchObject({ code: 'PT409' })
    await choose(x, a.deal)
  })
  await asUser(b.u, async () => {
    expect(await choices(x)).toBeNull()
    expect(await value(`select count(*) from incoming_selections where analysis_id='${x}'`)).toBe(0)
    await expect(choose(x, a.deal)).rejects.toMatchObject({ code: '42501' })
    await expect(choose(y, a.deal)).rejects.toMatchObject({ code: 'PT409' })
    for (const sql of [
      'delete from incoming_selections',
      'update incoming_selections set version=9',
      'insert into incoming_selections default values',
    ])
      await expect(db.exec(sql)).rejects.toMatchObject({ code: '42501' })
  })
  await expect(
    db.exec(`update incoming_selections set analysis_id='${y}' where analysis_id='${x}'`)
  ).rejects.toMatchObject({ code: '23503' })
  await db.exec(`update profiles set account_role='viewer' where user_id='${b.u}'`)
  await asUser(b.u, async () => {
    expect((await choices(y)).candidates).toHaveLength(2)
    await expect(choose(y, b.deal)).rejects.toMatchObject({ code: '42501' })
  })
  await db.exec(
    `update accounts set plan_status='trialing', trial_ends_at=now()-interval '1 day' where id='${a.a}'`
  )
  await asUser(a.u, async () => {
    await expect(choose(x, a.second, 1)).rejects.toMatchObject({ code: '42501' })
  })
})

test('RF-KOM-001c-T06 rollback do ingresso múltiplo e nova tentativa', async () => {
  const o = await multiple()
  await db.exec(
    'alter table incoming_analyses add constraint fail_multi check(not multiple_open) not valid'
  )
  try {
    await expect(o.send()).rejects.toMatchObject({ code: '23514' })
    expect(await value(`select count(*) ${o.analysis}`)).toBe(0)
    expect(await value(`select count(*) from conversations where account_id='${o.a}'`)).toBe(0)
  } finally {
    await db.exec('alter table incoming_analyses drop constraint fail_multi')
  }
  await o.send()
  expect(await o.analysisId()).toBeTruthy()
})

test('RF-KOM-001c-T07 mantém ciclos separados, sem reabrir nem escolher em ciclo anterior', async () => {
  const { o, a, other } = legacyMultiple
  expect(await value(`select predecessor_id from incoming_analyses where id='${other}'`)).toBeNull()
  expect(await value(`select predates_cycle_tracking from incoming_analyses where id='${other}'`)).toBe(true)
  await asUser(o.u, async () => {
    await expect(choose(a, o.second, 1)).rejects.toMatchObject({ code: 'PT409' })
    expect((await choices(other)).selected).toBeNull()
    await choose(other, o.second)
  })
  expect(await value(`select original_deal_id from incoming_selections where analysis_id='${a}'`)).toBe(
    o.deal
  )
})

test('RF-KOM-001c-T08 destino único excluído não vira análise múltipla', async () => {
  const o = await commercial()
  await ingest(o)
  const a = await value(`select id ${o.analysis}`)
  await db.exec(`delete from deals where id='${o.deal}'`)
  await asUser(o.u, async () => {
    expect(await choices(a)).toBeNull()
    await expect(choose(a, o.deal)).rejects.toMatchObject({ code: 'PT409' })
  })
})

// RF-KOM-002b/002e. O destino tem conversa própria e pode estar em outro funil.
async function linkCase(provisional: boolean, distinct: boolean) {
  const o = await configured()
  const source = await chat(o)
  if (provisional) await source.send('first')
  const old = await value(
    `select (select provisional_deal_id from incoming_analyses where conversation_id='${source.v}')`
  )
  const other = await chat(o)
  const destination = distinct ? other.c : source.c
  const funnel = await pipeline(o.a, o.u)
  const stage = await value(`insert into pipeline_stages(pipeline_id,name,position)
    values ('${funnel}','Proposta',1) returning id`)
  const add = () =>
    value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,
    conversation_id,title,value,assigned_to)
    select '${o.a}','${o.u}','${funnel}','${stage}','${destination}','${other.v}','Venda',178,id
    from profiles where user_id='${o.u}' returning id`)
  const dealId = await add()
  if (!provisional) {
    if (distinct)
      await db.exec(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title)
      values ('${o.a}','${o.u}','${funnel}','${stage}','${source.c}','Detectado')`)
    await source.send('first')
  }
  const analysisId = await value(
    `select id from incoming_analyses where conversation_id='${source.v}'`
  )
  const body = {
    action: 'link',
    analysisId,
    dealId,
    sourceContactId: source.c,
    destinationContactId: destination,
    version: 0,
  }
  const post = async (fields: Record<string, unknown> = {}, owner: Owner = o) => {
    await sessionFor(owner)
    return linkPost(
      new Request('http://localhost/api/conversations/' + source.v + '/incoming', {
        method: 'POST',
        body: JSON.stringify({ ...body, ...fields }),
      }),
      { params: Promise.resolve({ id: source.v }) }
    )
  }
  const snapshot = async (all = false) => {
    const tables = [
      'contacts',
      'conversations',
      'messages',
      'deals',
      'incoming_analyses',
      'incoming_decisions',
      'incoming_selections',
    ]
    const result = []
    for (const table of tables) {
      const filter = !all && table === 'deals' && old ? `where id<>'${old}'` : ''
      result.push(
        await value(
          `select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from ${table} t ${filter}`
        )
      )
      if (!all && table === 'deals') break
    }
    return result
  }
  return { ...o, ...body, source, old, post, snapshot, add }
}

async function verifyLink(provisional: boolean, distinct: boolean) {
  const o = await linkCase(provisional, distinct)
  const before = await o.snapshot()
  await asUser(o.u, async () => {
    const options = await value(`select incoming_link_options('${o.analysisId}','',0)`)
    expect(options).toMatchObject({
      source: o.source.c,
      options: expect.arrayContaining([expect.objectContaining({ id: o.dealId })]),
    })
  })
  const res = await o.post({ confirmDistinct: distinct })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ id: o.dealId, contact_id: o.destinationContactId })
  expect(await o.snapshot()).toEqual(before)
  const saved = await value(
    `select to_jsonb(i) from incoming_analyses i where id='${o.analysisId}'`
  )
  expect(saved).toMatchObject({
    linked_deal_id: o.dealId,
    target_deal_id: o.dealId,
    linked_by: o.u,
    linked_at: expect.any(String),
    distinct_confirmed: distinct,
    removed_provisional_id: o.old,
    provisional_deal_id: null,
    released_contact_id: o.source.c,
    destination_contact_id: o.destinationContactId,
  })
  if (provisional) {
    expect(await value(`select count(*) from deals where id='${o.old}'`)).toBe(0)
    expect((await decide(o, o.old, 'reject')).status).toBe(409)
  }
  const after = await o.snapshot(true)
  expect((await o.post({ confirmDistinct: distinct })).status).toBe(200)
  expect(await o.snapshot(true)).toEqual(after)
}

test('RF-KOM-002b-T01 mesmo contato com provisório, outro funil e repetição', () =>
  verifyLink(true, false))
test('RF-KOM-002b-T02 mesmo contato sem provisório, preserva conversa anterior', () =>
  verifyLink(false, false))
test('RF-KOM-002e-T01 contatos distintos com provisório e confirmação', () =>
  verifyLink(true, true))
test('RF-KOM-002e-T02 contatos distintos sem provisório e com confirmação', () =>
  verifyLink(false, true))

test('RF-KOM-002e-T03 sem confirmação explícita nenhuma gravação é feita', async () => {
  for (const provisional of [true, false]) {
    const o = await linkCase(provisional, true)
    const before = await o.snapshot(true)
    expect((await o.post()).status).toBe(409)
    expect((await o.post({ confirmDistinct: false })).status).toBe(409)
    expect((await o.post({ confirmDistinct: 'true' })).status).toBe(422)
    expect(await o.snapshot(true)).toEqual(before)
  }
})
test('RF-KOM-002e-T04 mudança de identidade invalida confirmação anterior', async () => {
  const o = await linkCase(true, true)
  const other = await chat(o)
  await db.exec(`update deals set contact_id='${other.c}' where id='${o.dealId}'`)
  const before = await o.snapshot(true)
  expect((await o.post({ confirmDistinct: true })).status).toBe(409)
  expect(await o.snapshot(true)).toEqual(before)
})
test('RF-KOM-002b-T03 D1 revalida Entrada, ganho, perda, exclusão e aceite', async () => {
  const o = await linkCase(true, false)
  expect((await o.post({ dealId: o.old })).status).toBe(409)
  for (const status of ['won', 'lost']) {
    await db.exec(`update deals set status='${status}' where id='${o.dealId}'`)
    expect((await o.post()).status).toBe(409)
  }
  await db.exec(`delete from deals where id='${o.dealId}'`)
  expect((await o.post()).status).toBe(409)
  const dealId = await o.add()
  expect((await decide(o, o.old, 'accept')).status).toBe(200)
  expect((await o.post({ dealId })).status).toBe(409)
})
test('RF-KOM-002b-T04 isolamento SQL e HTTP, viewer e conta sem escrita', async () => {
  const o = await linkCase(true, false),
    b = await linkCase(false, true)
  expect((await o.post({}, b)).status).toBe(404)
  expect(
    (
      await o.post({
        dealId: b.dealId,
        destinationContactId: b.destinationContactId,
        confirmDistinct: true,
      })
    ).status
  ).toBe(409)
  await asUser(b.u, async () => {
    expect(await value(`select incoming_link_options('${o.analysisId}','',0)`)).toBeNull()
    await expect(
      value(
        `select link_incoming('${o.a}','${o.source.v}','${o.analysisId}','${o.dealId}',0,'${o.source.c}','${o.source.c}',true)`
      )
    ).rejects.toMatchObject({ code: '42501' })
  })
  await db.exec(
    `update accounts set plan_status='trialing',trial_ends_at=now()-interval '1 day' where id='${o.a}'`
  )
  expect((await o.post()).status).toBe(403)
  await db.exec(`update profiles set account_role='viewer' where user_id='${b.u}'`)
  expect((await b.post({ confirmDistinct: true })).status).toBe(403)
})
test('RF-KOM-002b-T05 é atômico até após excluir o provisório, admite nova tentativa', async () => {
  const o = await linkCase(true, false)
  const before = await o.snapshot(true)
  await db.exec(
    `alter table incoming_analyses add constraint fail_link check(linked_deal_id<>'${o.dealId}')`
  )
  try {
    expect((await o.post()).status).toBe(500)
    expect(await o.snapshot(true)).toEqual(before)
  } finally {
    await db.exec('alter table incoming_analyses drop constraint fail_link')
  }
  expect((await o.post()).status).toBe(200)
})
test('RF-KOM-002b-T06 seleção pendente, conflito de versão, histórico após exclusão', async () => {
  const o = await multiple()
  await o.send()
  const a = await o.analysisId()
  const v = await value(`select conversation_id from incoming_analyses where id='${a}'`)
  await asUser(o.u, async () => {
    await choose(a, o.deal)
    const link = (version: number) =>
      value(
        `select link_incoming('${o.a}','${v}','${a}','${o.deal}',${version},'${o.c}','${o.c}',false)->>'status'`
      )
    expect(await link(0)).toBe('409')
    expect(await link(1)).toBe('200')
  })
  await db.exec(`delete from deals where id='${o.deal}'`)
  expect(
    await value(
      `select linked_deal_id from incoming_analyses where id='${a}' and target_deal_id is null and selection_version=1`
    )
  ).toBe(o.deal)
  expect(
    await value(`select original_deal_id from incoming_selections where analysis_id='${a}'`)
  ).toBe(o.deal)
  await asUser(o.u, async () => {
    expect(await choices(a)).toBeNull()
    await expect(choose(a, o.second, 1)).rejects.toMatchObject({ code: 'PT409' })
  })
})

test('RF-KOM-002b-T09 ciclo anterior e provisório recusado não permitem vínculo', async () => {
  const o = await linkCase(true, false)
  expect((await decide(o, o.old, 'reject')).status).toBe(204)
  expect((await o.post()).status).toBe(409)
  const another = legacyLink
  expect(await value(`select predecessor_id from incoming_analyses where conversation_id='${another.source.v}' and cycle=2`)).toBeNull()
  const before = await another.snapshot(true)
  expect((await another.post()).status).toBe(409)
  expect(await another.snapshot(true)).toEqual(before)
})

// RF-KOM-002c / D7. Os ingressos passam pela RPC real, inclusive a detecção
// de cadastro novo. Apenas ciclos futuros são simulados na massa de teste.
const visible = (c: string) => value(`select count(*) from visible_contacts where id='${c}'`)
async function visibilityCase() {
  const owner = await pending()
  const { rows: [row] } = await db.query<{ c: string; v: string; analysis: string }>(
    `select d.contact_id c, i.conversation_id v, i.id analysis from incoming_analyses i
     join deals d on d.id=i.provisional_deal_id where d.id=$1`, [owner.deal])
  return { ...owner, ...row }
}

async function laterAnalysis(o: Awaited<ReturnType<typeof visibilityCase>>) {
  const next = await ingest(o, 'whatsapp', undefined, 'later')
  return value(`insert into incoming_analyses(account_id,conversation_id,cycle,origin_channel,
    origin_message_id,duplicate,multiple_open) values
    ('${o.a}','${o.v}',2,'whatsapp','${next.message_id}',true,true) returning id`)
}

test('RF-KOM-002c-T01 histórico anterior à 096 com provisório continua visível', async () => {
  expect(await visible(legacyContact)).toBe(1)
})

test('RF-KOM-002c-T02 preexistente não fica oculto nem após recusa', async () => {
  const o = await account()
  const c = await value(`insert into contacts(account_id,user_id,name,phone)
    values ('${o.a}','${o.u}','Ana','5550001') returning id`)
  await ingest(o)
  const deal = await value(`select id from deals where contact_id='${c}'`)
  expect(await visible(c)).toBe(1)
  expect((await decide(o, deal, 'reject')).status).toBe(204)
  expect(await visible(c)).toBe(1)
})

test('RF-KOM-002c-T03 ingresso novo e reentrega deixam uma pendência', async () => {
  const o = await visibilityCase()
  await ingest(o)
  expect(await visible(o.c)).toBe(0)
  expect(await value(`select count(*) from incoming_pending_contacts where account_id='${o.a}'`)).toBe(1)
})

test('RF-KOM-002c-T04 aceite libera o cadastro', async () => {
  const o = await visibilityCase()
  expect(await visible(o.c)).toBe(0)
  expect((await decide(o, o.deal, 'accept')).status).toBe(200)
  expect(await visible(o.c)).toBe(1)
})

test('RF-KOM-002c-T05 recusa mantém pendência e preserva a origem', async () => {
  const o = await visibilityCase()
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  expect(await visible(o.c)).toBe(0)
  expect(await value(`select rejected_deal_id from incoming_analyses where id='${o.analysis}'`)).toBe(o.deal)
})

test('RF-KOM-002c-T06 escolha pendente não libera o contato', async () => {
  const o = await visibilityCase()
  const p = await value(`select pipeline_id from deals where id='${o.deal}'`)
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  const after = await value(`select (effective_rejected_at+interval '1 second')::text
    from incoming_decisions where deal_id='${o.deal}'`)
  const candidate = await value(`insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
    select '${o.a}','${o.u}','${o.c}','${p}',id,'Candidato' from pipeline_stages
    where pipeline_id='${p}' and kind='normal' limit 1 returning id`)
  await db.exec(`insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
    select '${o.a}','${o.u}','${o.c}','${p}',id,'Outro' from pipeline_stages
    where pipeline_id='${p}' and kind='normal' limit 1`)
  await ingest(o, 'whatsapp', undefined, 'eligible', undefined, {
    inbound_time_status: 'valid', inbound_time_source: 'provider', inbound_occurred_at: after,
  })
  const analysis = await value(`select id from incoming_analyses where account_id='${o.a}' and cycle=2
    and predecessor_id='${o.analysis}' and multiple_open`)
  await asUser(o.u, async () => {
    expect(await choose(analysis, candidate)).toBe(1)
    expect(await visible(o.c)).toBe(0)
  })
})

for (const distinct of [false, true]) {
  test(`RF-KOM-002c-${distinct ? 'T08' : 'T07'} vínculo definitivo libera a origem, distintos=${distinct}`, async () => {
    const o = await visibilityCase()
    const destination = distinct ? (await chat(o)).c : o.c
    const target = await value(`insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
      select d.account_id,d.user_id,'${destination}',d.pipeline_id,s.id,'Destino' from deals d
      join pipeline_stages s on s.pipeline_id=d.pipeline_id where d.id='${o.deal}' and s.kind='normal'
      limit 1 returning id`)
    const link = (confirm: boolean) => value(`select link_incoming('${o.a}','${o.v}','${o.analysis}',
      '${target}',0,'${o.c}','${destination}',${confirm})->>'status'`)
    await asUser(o.u, async () => {
      if (distinct) {
        expect(await link(false)).toBe('409')
        expect(await visible(destination)).toBe(1)
      }
      expect(await visible(o.c)).toBe(0)
      expect(await link(distinct)).toBe('200')
      expect(await visible(o.c)).toBe(1)
      expect(await value(`select contact_id from deals where id='${target}'`)).toBe(destination)
      expect(await value(`select contact_id from conversations where id='${o.v}'`)).toBe(o.c)
    })
    await db.exec(`delete from deals where id='${target}'`)
    // O vínculo não é recusa: a tentativa privilegiada de fabricar
    // um ciclo futuro é rejeitada por D16; a visibilidade permanece.
    await expect(laterAnalysis(o)).rejects.toMatchObject({ code: '23514' })
    expect(await value(`select count(*) from incoming_analyses where account_id='${o.a}'`)).toBe(1)
    expect(await visible(o.c)).toBe(1)
  })
}

test('RF-KOM-002c-T09 Entrada desativada mantém visibilidade imediata', async () => {
  const o = await configured()
  expect((await toggle(o, o.p, false)).status).toBe(200)
  await ingest(o)
  expect(await value(`select count(*) from visible_contacts where account_id='${o.a}'`)).toBe(1)
})

test('RF-KOM-002c-T10 tentativa de novo ciclo sem recusa não revoga aceite', async () => {
  const o = await visibilityCase()
  expect((await decide(o, o.deal, 'accept')).status).toBe(200)
  await expect(laterAnalysis(o)).rejects.toMatchObject({ code: '23514' })
  expect(await value(`select count(*) from incoming_analyses where account_id='${o.a}'`)).toBe(1)
  expect(await visible(o.c)).toBe(1)
})

test('RF-KOM-002c-T11 busca, país, etiquetas, paginação e total usam a mesma população', async () => {
  const o = await visibilityCase()
  const tag = await value(`insert into tags(account_id,user_id,name) values ('${o.a}','${o.u}','Lista') returning id`)
  await db.exec(`insert into contacts(account_id,user_id,phone,name)
    select '${o.a}','${o.u}',phone,name from (values ('551','Ana A'),('552','Ana B'),
    ('331','Ana C'),('553','Bia')) x(phone,name);
    insert into contact_tags(contact_id,tag_id) select id,'${tag}' from contacts where account_id='${o.a}'`)
  await asUser(o.u, async () => {
    for (const offset of [0, 1, 2]) {
      const plain = await db.query(`select id,count(*) over() total from visible_contacts
        where name ilike '%ana%' and phone_normalized like '55%'
        order by created_at desc,id limit 1 offset ${offset}`)
      const tagged = await db.query(`select (contact).id, total_count total
        from filter_contacts_by_tags(array['${tag}']::uuid[],'ana',1,${offset},'55%')`)
      expect(tagged.rows).toEqual(plain.rows)
      expect(plain.rows).toHaveLength(offset < 2 ? 1 : 0)
      if (offset < 2) expect(plain.rows[0]).toMatchObject({ total: 2, id: expect.not.stringMatching(o.c) })
    }
    expect(await value(`select count(*) from visible_contacts where phone='5550001'`)).toBe(0)
    expect(await value(`select count(*) from filter_contacts_by_tags(array['${tag}']::uuid[],'5550001')`)).toBe(0)
  })
  expect((await decide(o, o.deal, 'accept')).status).toBe(200)
  await asUser(o.u, async () => {
    expect(await value(`select total_count from filter_contacts_by_tags(array['${tag}']::uuid[],'ana',1,0,'55%')`)).toBe(3)
  })
})

test('RF-KOM-002c-T12 chat autorizado continua acessível antes e depois da recusa', async () => {
  const o = await visibilityCase()
  const read = () => asUser(o.u, async () => {
    expect(await visible(o.c)).toBe(0)
    expect(await value(`select m.content_text from messages m join conversations v on v.id=m.conversation_id
      join contacts c on c.id=v.contact_id where c.id='${o.c}' and v.id='${o.v}'`)).toBe('Oi')
  })
  await read()
  expect((await decide(o, o.deal, 'reject')).status).toBe(204)
  await read()
})

test('RF-KOM-002c-T13 falha de pendência reverte o ingresso e rollback de aceite não libera', async () => {
  const o = await account()
  await db.exec(`alter table incoming_pending_contacts add constraint fail_pending
    check(account_id<>'${o.a}') not valid`)
  try {
    await expect(ingest(o)).rejects.toMatchObject({ code: '23514' })
    for (const table of ['contacts','conversations','deals','incoming_analyses','incoming_pending_contacts']) {
      expect(await value(`select count(*) from ${table} where account_id='${o.a}'`)).toBe(0)
    }
  } finally {
    await db.exec('alter table incoming_pending_contacts drop constraint fail_pending')
  }
  await ingest(o)
  const c = await value(`select id from contacts where account_id='${o.a}'`)
  const deal = await value(`select id from deals where account_id='${o.a}'`)
  await db.exec('begin')
  try {
    expect((await decide(o, deal, 'accept')).status).toBe(200)
    expect(await visible(c)).toBe(1)
  } finally {
    await db.exec('rollback')
  }
  expect(await visible(c)).toBe(0)
  expect((await decide(o, deal, 'accept')).status).toBe(200)
  expect(await visible(c)).toBe(1)
})

test('RF-KOM-002c-T14 RLS, FK composta, viewer e ausência de escrita direta', async () => {
  const a = await visibilityCase()
  const b = await account()
  const other = await chat(b)
  await expect(db.exec(`insert into incoming_pending_contacts(account_id,contact_id)
    values ('${a.a}','${other.c}')`)).rejects.toMatchObject({code:'23503'})
  await asUser(b.u, async () => {
    expect(await value(`select count(*) from incoming_pending_contacts where contact_id='${a.c}'`)).toBe(0)
    expect(await value(`select count(*) from conversations where id='${a.v}'`)).toBe(0)
    expect(await visible(other.c)).toBe(1)
    await expect(db.exec('delete from incoming_pending_contacts')).rejects.toMatchObject({code:'42501'})
  })
  await db.exec(`update profiles set account_role='viewer' where user_id='${a.u}'`)
  await asUser(a.u, async () => {
    expect(await visible(a.c)).toBe(0)
    expect(await visible(other.c)).toBe(0)
    expect(await value(`select count(*) from conversations where id='${a.v}'`)).toBe(1)
    await expect(db.exec('delete from incoming_pending_contacts')).rejects.toMatchObject({code:'42501'})
  })
})

test('RF-KOM-002c-T16 troca de contato no chat não transfere a liberação do aceite', async () => {
  const o = await visibilityCase()
  await ingest(o, 'whatsapp', { phone: '5550002', name: 'Outro' }, 'other')
  const other = await value(`select id from contacts where account_id='${o.a}' and phone='5550002'`)
  const spare = await value(`insert into contacts(account_id,user_id,name,phone)
    values ('${o.a}','${o.u}','Terceiro','5550003') returning id`)
  await db.exec(`update profiles set account_role='agent' where user_id='${o.u}'`)
  await asUser(o.u, async () => {
    await db.exec(`update conversations set contact_id='${spare}' where contact_id='${other}';
      update conversations set contact_id='${other}' where id='${o.v}'`)
    expect(await value(`select contact_id from conversations where id='${o.v}'`)).toBe(other)
    expect(await visible(o.c)).toBe(0)
    expect(await visible(other)).toBe(0)
  })
  expect((await decide(o, o.deal, 'accept')).status).toBe(200)
  expect(await value(`select origin_contact_id from incoming_analyses where id='${o.analysis}'`)).toBe(o.c)
  await expect(db.exec(`update incoming_analyses set origin_contact_id='${other}'
    where id='${o.analysis}'`)).rejects.toMatchObject({ code: '23514' })
  await asUser(o.u, async () => {
    expect(await visible(o.c)).toBe(1)
    expect(await visible(other)).toBe(0)
    expect(await value(`select contact_id from incoming_pending_contacts where account_id='${o.a}'`)).toBe(other)
    expect(await value(`select contact_id from deals where id='${o.deal}'`)).toBe(o.c)
    expect(await value(`select contact_id from conversations where id='${o.v}'`)).toBe(other)
  })
})

async function acceptSnapshot(a: string) {
  const snapshot = []
  for (const table of ['contacts', 'conversations', 'deals', 'incoming_analyses', 'incoming_decisions',
    'incoming_pending_contacts', 'incoming_selections', 'deal_stage_events']) {
    snapshot.push(await value(`select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)
      from ${table} t where account_id='${a}'`))
  }
  snapshot.push(await value(`select jsonb_agg(to_jsonb(m) order by m.id) from messages m
    join conversations v on v.id=m.conversation_id where v.account_id='${a}'`))
  return snapshot
}

test('RF-KOM-002c-T17 exclusão da conversa preserva histórico, pendência e aceite retorna 409 sem efeitos', async () => {
  const o = await visibilityCase()
  await db.exec(`update profiles set account_role='agent' where user_id='${o.u}'`)
  await asUser(o.u, async () => {
    await db.exec(`update deals set conversation_id=null where id='${o.deal}';
      delete from conversations where id='${o.v}'`)
    expect(await value(`select count(*) from incoming_analyses where id='${o.analysis}'`)).toBe(1)
    expect(await value(`select live_conversation_id from incoming_analyses where id='${o.analysis}'`)).toBeNull()
    expect(await value(`select origin_analysis_id from incoming_pending_contacts where contact_id='${o.c}'`)).toBe(o.analysis)
  })
  const before = await acceptSnapshot(o.a)
  expect((await decide(o, o.deal, 'accept')).status).toBe(409)
  expect(await acceptSnapshot(o.a)).toEqual(before)
  expect(await visible(o.c)).toBe(0)
})

test('RF-KOM-002c-T18 origem imutável e FK de análise por conta', async () => {
  const o = await visibilityCase()
  const b = await visibilityCase()
  const other = await chat(o)
  for (const expr of [`contact_id='${other.c}'`, 'origin_analysis_id=null', 'id=gen_random_uuid()']) {
    await expect(db.exec(`update incoming_pending_contacts set ${expr}
      where contact_id='${o.c}'`)).rejects.toMatchObject({ code: '23514' })
  }
  await expect(db.exec(`update incoming_analyses set origin_pending_id=null
    where id='${o.analysis}'`)).rejects.toMatchObject({ code: '23514' })
  await expect(db.exec(`insert into incoming_pending_contacts(account_id,contact_id,origin_analysis_id)
    values ('${o.a}','${other.c}','${b.analysis}')`)).rejects.toMatchObject({ code: '23503' })
  expect((await decide(b, o.deal, 'accept')).status).toBe(404)
  expect(await visible(o.c)).toBe(0)
})

test('RF-KOM-002c-T19 prova incompleta ou contato do negócio divergente impede aceite', async () => {
  const o = await visibilityCase()
  const other = await chat(o)
  for (const change of [
    `update deals set contact_id='${other.c}' where id='${o.deal}'`,
    `delete from incoming_pending_contacts where contact_id='${o.c}'`,
  ]) {
    await db.exec('begin')
    try {
      await db.exec(change)
      const before = await acceptSnapshot(o.a)
      expect((await decide(o, o.deal, 'accept')).status).toBe(409)
      expect(await acceptSnapshot(o.a)).toEqual(before)
    } finally {
      await db.exec('rollback')
    }
  }
  const intact = await acceptSnapshot(o.a)
  await expect(db.exec(`delete from incoming_analyses where id='${o.analysis}'`))
    .rejects.toMatchObject({ code: '23514' })
  expect(await acceptSnapshot(o.a)).toEqual(intact)
  const orphan = await acceptSnapshot(legacyOrphan.a)
  // A perda antiga da análise não é reparada por inferência (D15/D16).
  expect((await decide(legacyOrphan, legacyOrphan.deal, 'accept')).status).toBe(409)
  expect(await acceptSnapshot(legacyOrphan.a)).toEqual(orphan)
  expect(await visible(legacyOrphan.c)).toBe(0)
  expect((await decide(o, o.deal, 'accept')).status).toBe(200)
  expect(await visible(o.c)).toBe(1)
})

test('RF-KOM-002c-T20 pendência anterior à 097 não ganha origem por inferência', async () => {
  const o = pendingBefore097
  const before = await acceptSnapshot(o.a)
  expect((await decide(o, o.deal, 'accept')).status).toBe(409)
  expect(await acceptSnapshot(o.a)).toEqual(before)
  expect(await value(`select count(*) from visible_contacts where account_id='${o.a}'`)).toBe(0)

  const other = await chat(o)
  await asUser(o.u, async () => {
    await db.exec(`update deals set contact_id='${other.c}' where id='${o.deal}'`)
  })
  const changed = await acceptSnapshot(o.a)
  expect((await decide(o, o.deal, 'accept')).status).toBe(409)
  expect(await acceptSnapshot(o.a)).toEqual(changed)
  await ingest(o, 'whatsapp', { phone: '5550007', name: 'Novo' }, 'new-after-097')
  const fresh = await value(`select d.id from deals d join contacts c on c.id=d.contact_id
    where d.account_id='${o.a}' and c.phone='5550007'`)
  expect((await decide(o, fresh, 'accept')).status).toBe(200)
  expect(await value(`select count(*) from incoming_pending_contacts where account_id='${o.a}'`)).toBe(1)
})
