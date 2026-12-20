import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { vector } from '@electric-sql/pglite-pgvector'
import { readFileSync, readdirSync } from 'node:fs'
import { letter, type EmailTransport, type Letter } from './mail'
import { verify } from './core'
import { test, expect } from 'vitest'

test('marketing: migrations, isolation and funnel', async () => {
  const db = new PGlite({ extensions: { uuid_ossp, vector } })
  await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create schema storage; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function auth.role() returns text language sql as $$ select current_user::text $$;
 create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());
 create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid,name text,bucket_id text,owner uuid);
 create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
 grant usage on schema auth to authenticated;
 create publication supabase_realtime;`)
  const dir = 'supabase/migrations/'
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith('.sql') && Number(n.slice(0, 3)) <= 88)
    .sort()) {
    try {
      await db.exec(readFileSync(dir + name, 'utf8'))
    } catch (e) {
      throw new Error(name + ' ' + String(e))
    }
  }
  const id = () => crypto.randomUUID()
  const user = id(),
    other = id(),
    site = id(),
    domain = id(),
    asset = id(),
    pipeline = id(),
    stage = id(),
    req = id()
  const value = async (sql: string) =>
    Object.values((await db.query<Record<string, string>>(sql)).rows[0])[0]
  await db.exec(
    `insert into auth.users(id,email) values ('${user}','first@example.invalid'),('${other}','second@example.invalid')`
  )
  const a = await value(`select account_id from profiles where user_id='${user}'`)
  const b = await value(`select account_id from profiles where user_id='${other}'`)
  await db.exec(`
 insert into site_channels(account_id,id,name,public_key) values ('${a}','${site}','Loja','test');
 insert into pipelines(account_id,user_id,id,name) values ('${a}','${user}','${pipeline}','Vendas');
 insert into pipeline_stages(id,pipeline_id,name) values ('${stage}','${pipeline}','Novo');
 insert into mkt_domains(id,account_id,host,purpose,status,diagnostics,checked_at) values ('${domain}','${a}','news.example.invalid','email','verified','{}',now());
 insert into mkt_assets(id,account_id,kind,revision,status,domain_id,site_channel_id,slug,blocks,family_id,settings)
 values ('${asset}','${a}','form',1,'draft','${domain}','${site}','teste','{}',gen_random_uuid(),'{"title":"Oferta","pipeline":"${pipeline}","stage":"${stage}"}');
 select mkt_publish('${a}','${asset}','${user}');
 `)
  const capture = (request = req, digest = 'first', body = {}) =>
    value(
      `select mkt_capture('${a}','${site}','${asset}','${request}','${digest}','${JSON.stringify({ email: 'customer@example.invalid', summary: 'Pedido', fields: {}, address: { email: 'test' }, consent: { email: true }, ...body })}')`
    )
  await db.exec('set role service_role')
  await expect(db.query(`select mkt_publish('${b}','${asset}','${other}')`)).rejects.toMatchObject({
    code: 'P0002',
  })
  expect(await capture()).toBe('created')
  expect(await capture()).toBe('duplicate')
  expect(await capture(req, 'changed')).toBe('conflict')
  await expect(capture(id(), 'bad', { fields: { [id()]: 'invalid' } })).rejects.toThrow()
  expect(await value('select count(*) from form_submissions')).toBe(1)
  const perm = await value('select id from mkt_permissions')
  const contact = await value('select contact_id from mkt_permissions')
  const delivery = await value('select id from mkt_deliveries')
  const reserve = () =>
    value(
      `select mkt_brevo_reserve('${a}','${domain}','${delivery}','<${delivery}@news.example.invalid>','verp')`
    )
  expect(await reserve()).toBe(false)
  await db.exec(`update mkt_domains set email_provider='brevo', contract_approved=true,
    technical_approved=true, diagnostics='{"Brevo":true}' where id='${domain}'`)
  expect(await reserve()).toBe(false)
  expect(
    await value(
      "select count(*) from information_schema.columns where table_schema='public' and table_name='mkt_domains' and column_name='reputation_checked_at'"
    )
  ).toBe(0)
  await db.exec(
    `update mkt_domains set sending_enabled=true, checked_at=now()-interval '25 hours' where id='${domain}'`
  )
  expect(await reserve()).toBe(false)
  await db.exec(`update mkt_domains set checked_at=now(), status='paused' where id='${domain}'`)
  expect(await reserve()).toBe(false)
  await db.exec(`update mkt_domains set status='verified' where id='${domain}'`)
  expect(await reserve()).toBe(true)
  expect(await reserve()).toBe(false)
  const mailbox: Letter[] = []
  const fake: EmailTransport = {
    send: async (message) => {
      mailbox.push(message)
      return message.messageId
    },
  }
  const sendTest = async (mail_kind: string, messageId: string) => {
    await fake.send(
      letter(
        { id: messageId, permission_id: perm, mail_kind },
        'news.example.invalid',
        'customer@example.invalid',
        'https://example.invalid',
        'Boas-vindas!',
        false,
        []
      )
    )
  }
  await sendTest('confirm', delivery)
  const proof = mailbox[0].text.split('/preferences/')[1].split('\n')[0]
  expect(verify('confirm', proof)).toBe(perm)
  for (let i = 0; i < 2; i++)
    expect(await value(`select mkt_preference('${perm}','confirm')`)).toBe(true)
  expect(await value("select count(*) from mkt_deliveries where mail_kind='welcome'")).toBe(1)
  const welcomeId = await value("select id from mkt_deliveries where mail_kind='welcome'")
  expect(
    await value(`select mkt_reserve('${a}','${domain}',1,'${welcomeId}','welcome','welcome')`)
  ).toBe(false)
  expect(
    await value(`select mkt_reserve('${a}','${domain}',50,'${welcomeId}','welcome','welcome')`)
  ).toBe(true)
  await sendTest('welcome', welcomeId)
  expect(mailbox.map((x) => x.subject)).toEqual(['Confirme sua inscrição', 'Boas-vindas'])
  await db.exec("update mkt_deliveries set status='accepted'")
  await capture(id(), 'pending')
  await capture(id(), 'second', { consent: { email: false } })
  for (const table of ['deals', 'contacts', 'conversations', 'deal_stage_events'])
    expect(await value('select count(*) from ' + table), table).toBe(1)
  expect(await value('select count(*) from messages')).toBe(3)
  await db.exec(`set role authenticated; set request.jwt.claim.sub='${other}';`)
  for (const name of ['assets', 'campaigns', 'domains'])
    expect(await value('select count(*) from mkt_' + name)).toBe(0)
  await expect(db.exec("update mkt_domains set status='failed'")).rejects.toThrow()
  await expect(db.exec('select * from mkt_permissions')).rejects.toThrow()
  await expect(capture()).rejects.toThrow()
  await db.exec('reset role')
  await expect(
    db.exec(`insert into mkt_assets(account_id,kind,revision,status,domain_id,blocks,family_id,settings)
 values('${b}','form',1,'draft','${domain}','{}',gen_random_uuid(),'{}')`)
  ).rejects.toThrow()
  const feedback = (kind: string, recipient = 'test', mid = 'receipt') =>
    value(
      `select mkt_brevo_event('${delivery}','${recipient}','${mid}','${kind}','brevo:${kind}',now())`
    )
  await db.exec('set role authenticated')
  await expect(feedback('delivered')).rejects.toThrow()
  await db.exec('set role service_role')
  expect(await feedback('delivered', 'wrong')).toBe(false)
  expect(await feedback('delivered')).toBe(true)
  expect(await feedback('delivered')).toBe(false)
  expect(await feedback('complaint', 'test', 'other')).toBe(false)
  expect(await feedback('open')).toBe(false)
  expect(await feedback('click')).toBe(false)
  await db.exec(`insert into mkt_permissions(account_id,contact_id,address_hmac,channel,purpose,policy_version,source,status,proof)
    select account_id,contact_id,'analytics','analytics',purpose,policy_version,source,'granted',proof
    from mkt_permissions where id='${perm}'`)
  for (const kind of ['open', 'click', 'soft_bounce', 'unsubscribe', 'complaint', 'hard_bounce']) {
    expect(await feedback(kind), kind).toBe(true)
    expect(await feedback(kind), kind).toBe(false)
    if (kind === 'unsubscribe')
      expect(await value(`select status from mkt_permissions where id='${perm}'`)).toBe('revoked')
    if (['complaint', 'hard_bounce'].includes(kind))
      expect(await value(`select status from mkt_permissions where id='${perm}'`)).toBe(kind)
  }
  expect(await value(`select count(*) from mkt_events where account_id='${b}'`)).toBe(0)
  await db.exec('reset role')
  await db.exec(
    `select mkt_preference('${perm}','unsubscribe');select mkt_preference('${perm}','unsubscribe')`
  )
  expect(await value("select status from mkt_deliveries where status<>'accepted'")).toBe('canceled')
  const bounce = () => value(`select mkt_feedback('${delivery}','dsn','hard_bounce')`)
  expect(await bounce()).toBe(true)
  expect(await bounce()).toBe(false)
  expect(await value(`select mkt_forget('${a}','${contact}','${user}','audit')`)).toBe(true)
  expect(await value('select count(*) from contacts')).toBe(0)
  expect(await value("select total from mkt_counters where bucket='history:conversion'")).toBe(3)
  await db.exec(`insert into mkt_domains(account_id,host,purpose,status,diagnostics) values ('${b}','news.other.invalid','email','pending','{}');
 insert into account_invitations(account_id,token_hash,role,expires_at) values ('${a}','mock','agent',now()+interval '1 day')`)
  await expect(db.exec("select redeem_invitation('mock')")).rejects.toThrow(/already contains data/)
  expect(await value(`select count(*) from accounts where id='${b}'`)).toBe(1)
  await capture(id(), 'phone', { phone: '11999999999', email: null, consent: {}, address: {} })
  await capture(id(), 'phone2', { phone: '11999999999', email: null, consent: {}, address: {} })
  expect(await value("select count(*) from contacts where phone_normalized='11999999999'")).toBe(1)
  expect(await value('select count(*) from mkt_deliveries')).toBe(0)
  await db.close()
}, 90000)
