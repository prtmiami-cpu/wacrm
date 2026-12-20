import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { vector } from '@electric-sql/pglite-pgvector'
import { readFileSync, readdirSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'

const db = new PGlite({ extensions: { uuid_ossp, vector } })
const id = () => crypto.randomUUID()
const value = async (sql: string) =>
  Object.values((await db.query<Record<string, string>>(sql)).rows[0])[0]

beforeAll(async () => {
  await db.exec(readFileSync('supabase/ci/incoming-fixture.sql', 'utf8'))
  const dir = 'supabase/migrations/'
  for (const file of readdirSync(dir)
    .filter((n) => n.endsWith('.sql') && Number(n.slice(0, 3)) <= 89)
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
  expect(await value(`select count(*) from deals where contact_id='${c}' and status='open'`)).toBe(
    1
  )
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
    db.exec(
      `update whatsapp_config set incoming_pipeline_id='${foreign}' where account_id='${owner.a}'`
    )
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
