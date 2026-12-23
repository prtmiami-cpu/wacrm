import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

const db = new PGlite({ extensions: { uuid_ossp, vector } });
const id = () => crypto.randomUUID();
const value = async <T = string>(sql: string) =>
  Object.values((await db.query<Record<string, T>>(sql)).rows[0])[0];

beforeAll(async () => {
  await db.exec(readFileSync('supabase/ci/incoming-fixture.sql', 'utf8'));
  const dir = 'supabase/migrations/';
  for (const file of readdirSync(dir)
    .filter((n) => n.endsWith('.sql') && Number(n.slice(0, 3)) <= 99)
    .sort()) {
    await db.exec(readFileSync(dir + file, 'utf8'));
  }
}, 90000);
afterAll(async () => {
  await db.close();
});

async function account() {
  const u = id();
  await db.exec(
    `insert into auth.users(id,email) values ('${u}','${u}@example.invalid')`
  );
  return {
    u,
    a: await value(`select account_id from profiles where user_id='${u}'`),
  };
}
type Account = Awaited<ReturnType<typeof account>>;
type Timing = 'valid' | 'absent' | 'invalid' | 'legacy';

async function send(
  o: Account,
  messageId: string,
  status: Timing,
  occurred: string | null,
  phone = '5550001'
) {
  const message = {
    message_id: messageId,
    content_type: 'text',
    inbound_channel: 'whatsapp',
    content_text: 'Mensagem fictícia',
    created_at: occurred ?? new Date().toISOString(),
    inbound_time_status: status,
    inbound_time_source:
      status === 'legacy' ? null : status === 'absent' ? 'server' : 'provider',
    inbound_occurred_at: occurred,
  };
  return (
    await db.query<{
      result: {
        message_id: string | null;
        conversation: { id: string };
        contact: { id: string };
      };
    }>('select ingest_chat_message($1,$2,$3,$4) as result', [
      o.a,
      o.u,
      { phone, name: 'Fictício' },
      message,
    ])
  ).rows[0].result;
}
async function decide(o: Account, d: string, action: 'accept' | 'reject') {
  await db.exec(`set request.jwt.claim.sub='${o.u}'; set role authenticated`);
  try {
    return (
      await db.query<{ result: { status: number } }>(
        'select decide_incoming($1,$2,$3) result',
        [o.a, d, action]
      )
    ).rows[0].result.status;
  } finally {
    await db.exec('reset role; reset request.jwt.claim.sub');
  }
}
const count = (o: Account) =>
  value<number>(
    `select count(*) from incoming_analyses where account_id='${o.a}'`
  );
const deal = (o: Account) =>
  value(
    `select id from deals where account_id='${o.a}' order by created_at desc,id desc limit 1`
  );
const visibility = (c: string) =>
  value<number>(`select count(*) from visible_contacts where id='${c}'`);
async function rejected() {
  const o = await account();
  const first = await send(o, 'first', 'valid', new Date().toISOString());
  const d = await deal(o);
  const a1 = await value(
    `select id from incoming_analyses where account_id='${o.a}'`
  );
  expect(await decide(o, d, 'reject')).toBe(204);
  const at = await value(
    `select effective_rejected_at::text from incoming_decisions where deal_id='${d}'`
  );
  const before = await value(
    `select ('${at}'::timestamptz - interval '1 second')::text`
  );
  const after = await value(
    `select ('${at}'::timestamptz + interval '1 second')::text`
  );
  return { ...o, first, d, a1, at, before, after };
}

test('RF-KOM-002d D9 D13 D14 anterior, igual, inválida, legado e repetição não reabrem; posterior abre uma única vez', async () => {
  const o = await rejected();
  await send(o, 'first', 'valid', o.after);
  await send(o, 'older', 'valid', o.before);
  await send(o, 'equal', 'valid', o.at);
  await send(o, 'invalid', 'invalid', null);
  await send(o, 'legacy', 'legacy', null);
  expect(await count(o)).toBe(1);
  await send(o, 'later', 'valid', o.after);
  await send(o, 'continuation', 'valid', o.after);
  await send(o, 'later', 'valid', o.after);
  expect(await count(o)).toBe(2);
  expect(
    await value(
      `select predecessor_id from incoming_analyses where account_id='${o.a}' and cycle=2`
    )
  ).toBe(o.a1);
  expect(
    await value<number>(`select count(*) from deals where account_id='${o.a}'`)
  ).toBe(1);
});

test('RF-KOM-002d D19 inválida não consome primeiro ingresso e metadados persistem', async () => {
  const o = await account();
  const inv = await send(o, 'bad', 'invalid', null);
  expect(await count(o)).toBe(0);
  const row = (
    await db.query<{
      created_at: Date;
    }>(`select inbound_time_status,inbound_time_source,inbound_occurred_at,created_at
    from messages where id='${inv.message_id}'`)
  ).rows[0];
  expect(row).toMatchObject({
    inbound_time_status: 'invalid',
    inbound_time_source: 'provider',
    inbound_occurred_at: null,
  });
  expect(row.created_at).toBeTruthy();
  await send(o, 'good', 'absent', new Date().toISOString());
  expect(await count(o)).toBe(1);
});

test('RF-KOM-002d D14 D20 decisão em transação aberta usa clock efetivo, mesmo com constraints imediatas', async () => {
  const o = await account();
  await send(o, 'first', 'valid', new Date().toISOString());
  const d = await deal(o);
  await db.exec('begin');
  try {
    const start = await value('select transaction_timestamp()::text');
    await db.exec('select pg_sleep(0.02); set constraints all immediate');
    expect(await decide(o, d, 'reject')).toBe(204);
    expect(
      await value<boolean>(`select effective_rejected_at>'${start}'::timestamptz
      from incoming_decisions where deal_id='${d}'`)
    ).toBe(true);
    await db.exec('commit');
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
  expect(await value('show track_commit_timestamp')).toBe('off');
});

test('RF-KOM-002d D15 D16 histórico permanece após exclusão operacional e predecessor referenciado não é removível', async () => {
  const o = await rejected();
  await send(o, 'later', 'valid', o.after);
  const a2 = await value(
    `select id from incoming_analyses where account_id='${o.a}' and cycle=2`
  );
  await db.exec(`update deals set conversation_id=null where account_id='${o.a}';
    delete from conversations where id='${o.first.conversation.id}'`);
  expect(await count(o)).toBe(2);
  expect(
    await value<number>(
      `select count(*) from incoming_analyses where account_id='${o.a}' and live_conversation_id is null`
    )
  ).toBe(2);
  expect(
    await value(`select predecessor_id from incoming_analyses where id='${a2}'`)
  ).toBe(o.a1);
  expect(
    await value(
      `select rejected_deal_id from incoming_analyses where id='${o.a1}'`
    )
  ).toBe(o.d);
  await expect(
    db.exec(`delete from incoming_analyses where id='${o.a1}'`)
  ).rejects.toMatchObject({ code: '23514' });
  await expect(
    db.exec(`delete from incoming_decisions where deal_id='${o.d}'`)
  ).rejects.toMatchObject({ code: '23503' });
});

test('RF-KOM-002d D16 associação obrigatória, de mesma conta e imutável', async () => {
  const o = await rejected();
  const other = await rejected();
  const m = await send(o, 'old', 'valid', o.before);
  for (const pred of ['null', `'${other.a1}'`, `'${o.a1}'`]) {
    await expect(
      db.exec(`insert into incoming_analyses(account_id,conversation_id,cycle,origin_channel,
      origin_message_id,duplicate,predecessor_id)
      values ('${o.a}','${o.first.conversation.id}',2,'whatsapp','${m.message_id}',false,${pred})`)
    ).rejects.toMatchObject({ code: '23514' });
  }
  await send(o, 'later', 'valid', o.after);
  await expect(
    db.exec(`update incoming_analyses set predecessor_id='${other.a1}'
    where account_id='${o.a}' and cycle=2`)
  ).rejects.toMatchObject({ code: '23514' });
  expect(await count(o)).toBe(2);
});

test('RF-KOM-002d D7 D8 liberação do sucessor usa a pendência original e não altera sua identidade', async () => {
  const o = await rejected();
  expect(await visibility(o.first.contact.id)).toBe(0);
  await send(o, 'later', 'valid', o.after);
  expect(await visibility(o.first.contact.id)).toBe(0);
  expect(await decide(o, await deal(o), 'accept')).toBe(200);
  expect(await visibility(o.first.contact.id)).toBe(1);
  expect(
    await value(
      `select origin_contact_id from incoming_analyses where id='${o.a1}'`
    )
  ).toBe(o.first.contact.id);
});

test('RF-KOM-002d D10 Entrada desativada consome recusa, cria negócio normal e torna contato visível', async () => {
  const o = await rejected();
  const pipeline = await value(
    `select id from pipelines where account_id='${o.a}' limit 1`
  );
  await db.exec(`set request.jwt.claim.sub='${o.u}'; set role authenticated`);
  try {
    await db.query('select set_incoming_enabled($1,$2,false)', [o.a, pipeline]);
  } finally {
    await db.exec('reset role; reset request.jwt.claim.sub');
  }
  await send(o, 'later', 'valid', o.after);
  expect(await count(o)).toBe(1);
  expect(await visibility(o.first.contact.id)).toBe(1);
  expect(
    await value<number>(
      `select count(*) from incoming_cycle_consumptions where account_id='${o.a}'`
    )
  ).toBe(1);
  expect(
    await value(
      `select s.kind from deals d join pipeline_stages s on s.id=d.stage_id where d.account_id='${o.a}'`
    )
  ).toBe('normal');
  await db.exec(`delete from deals where account_id='${o.a}'`);
  await send(o, 'continued', 'valid', o.after);
  expect(
    await value<number>(`select count(*) from deals where account_id='${o.a}'`)
  ).toBe(0);
});

test('RF-KOM-002d D20 rollback da decisão não deixa recusa temporal nem reabertura', async () => {
  const o = await account();
  await send(o, 'first', 'valid', new Date().toISOString());
  const d = await deal(o);
  await db.exec('begin');
  expect(await decide(o, d, 'reject')).toBe(204);
  await db.exec('rollback');
  expect(
    await value<number>(
      `select count(*) from incoming_decisions where deal_id='${d}'`
    )
  ).toBe(0);
  await send(o, 'after-rollback', 'absent', new Date().toISOString());
  expect(await count(o)).toBe(1);
  expect(await deal(o)).toBe(d);
});

test.each([1, 2])(
  'RF-KOM-002d D10 após recusa com %i negócios abertos mantém duplicidade e escolha comercial',
  async (n) => {
    const o = await rejected();
    const open = [];
    for (let i = 0; i < n; i++) {
      open.push(
        await value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title)
      select '${o.a}','${o.u}',p.id,s.id,'${o.first.contact.id}','Negócio fictício ${i}'
      from pipelines p join pipeline_stages s on s.pipeline_id=p.id and s.kind='normal'
      where p.account_id='${o.a}' order by s.position,s.id limit 1 returning id`)
      );
    }
    await send(o, 'later', 'valid', o.after);
    const next = (
      await db.query(`select duplicate,multiple_open,target_deal_id,provisional_deal_id,predecessor_id
    from incoming_analyses where account_id='${o.a}' and cycle=2`)
    ).rows[0];
    expect(next).toMatchObject({
      duplicate: true,
      multiple_open: n > 1,
      target_deal_id: n === 1 ? open[0] : null,
      provisional_deal_id: null,
      predecessor_id: o.a1,
    });
    expect(
      await value<number>(
        `select count(*) from deals where account_id='${o.a}'`
      )
    ).toBe(n);
  }
);

test('RF-KOM-002d D16 rollback de novo ciclo preserva recusa e associação; nova tentativa válida', async () => {
  const o = await rejected();
  await db.exec('begin');
  await send(o, 'later', 'valid', o.after);
  expect(await count(o)).toBe(2);
  await db.exec('rollback');
  expect(await count(o)).toBe(1);
  expect(
    await value<number>(
      `select count(*) from messages where conversation_id='${o.first.conversation.id}' and message_id='later'`
    )
  ).toBe(0);
  await send(o, 'later', 'valid', o.after);
  expect(await count(o)).toBe(2);
});

test('RF-KOM-002d D19 classificação temporal imutável sob alteração de estado da mensagem', async () => {
  const o = await account();
  const m = await send(o, 'valid', 'valid', new Date().toISOString());
  await db.exec(`update messages set status='read' where id='${m.message_id}'`);
  expect(
    await value(
      `select inbound_time_status from messages where id='${m.message_id}'`
    )
  ).toBe('valid');
  await expect(
    db.exec(`update messages set inbound_occurred_at=clock_timestamp()+interval '1 day'
    where id='${m.message_id}'`)
  ).rejects.toMatchObject({ code: '23514' });
});

test('RF-KOM-002d D11 origem automática prospectiva sobrevive a exclusão de negócio e conversa', async () => {
  const o = await account();
  const m = await send(o, 'valid', 'valid', new Date().toISOString());
  const d = await deal(o);
  await db.exec(
    `delete from deals where id='${d}'; delete from conversations where id='${m.conversation.id}'`
  );
  expect(
    await value(`select deal_id from incoming_automatic_deals where account_id='${o.a}'
    and origin_message_id='${m.message_id}'`)
  ).toBe(d);
  await expect(
    db.exec(`delete from incoming_automatic_deals where account_id='${o.a}'`)
  ).rejects.toMatchObject({ code: '23514' });
});


// A conversa e o negócio podem ser reassociados por agentes, mas a
// liberação não pode ser transferida para outra identidade pendente.
test.each([1, 2])('RF-KOM-002d D7/D8 vínculo do ciclo %i não libera terceiro nem rompe histórico', async (cycle) => {
  const o = await account();
  const first = await send(o, 'first', 'valid', new Date().toISOString());
  let a = await value(`select id from incoming_analyses where account_id='${o.a}'`);
  if (cycle === 2) {
    const d = await deal(o);
    expect(await decide(o, d, 'reject')).toBe(204);
    const at = await value(`select (effective_rejected_at+interval '1 second')::text
      from incoming_decisions where deal_id='${d}'`);
    await send(o, 'next', 'valid', at);
    a = await value(`select id from incoming_analyses where account_id='${o.a}' and cycle=2`);
  }
  const provisional = await value(`select provisional_deal_id from incoming_analyses where id='${a}'`);
  const other = await send(o, 'other', 'valid', new Date().toISOString(), '5550002');
  const spare = await value(`insert into contacts(account_id,user_id,phone,name)
    values ('${o.a}','${o.u}','5550003','Fictício reserva') returning id`);
  const target = await value(`insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title)
    select '${o.a}','${o.u}',p.id,s.id,'${other.contact.id}','Destino fictício'
    from pipelines p join pipeline_stages s on s.pipeline_id=p.id and s.kind='normal'
    where p.account_id='${o.a}' order by s.position,s.id limit 1 returning id`);
  await db.exec(`update conversations set contact_id='${spare}' where id='${other.conversation.id}';
    update conversations set contact_id='${other.contact.id}' where id='${first.conversation.id}';
    update deals set contact_id='${other.contact.id}' where id='${provisional}'`);
  const snapshot = async () => Promise.all([
    'deals','incoming_analyses','incoming_decisions','incoming_pending_contacts'
  ].map(t => value(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb)::text
    from ${t} t where account_id='${o.a}'`)));
  const before = await snapshot();
  const link = async (source: string) => {
    await db.exec(`set request.jwt.claim.sub='${o.u}'; set role authenticated`);
    try {
      return (await db.query<{result:{status:number}}>('select link_incoming($1,$2,$3,$4,0,$5,$6,true) result',
        [o.a,first.conversation.id,a,target,source,other.contact.id])).rows[0].result.status;
    } finally { await db.exec('reset role; reset request.jwt.claim.sub'); }
  };
  expect(await link(other.contact.id)).toBe(409);
  expect(await snapshot()).toEqual(before);
  expect(await visibility(first.contact.id)).toBe(0);
  expect(await visibility(other.contact.id)).toBe(0);
  await db.exec(`update conversations set contact_id='${first.contact.id}' where id='${first.conversation.id}';
    update conversations set contact_id='${other.contact.id}' where id='${other.conversation.id}';
    update deals set contact_id='${first.contact.id}' where id='${provisional}'`);
  expect(await link(first.contact.id)).toBe(200);
  expect(await visibility(first.contact.id)).toBe(1);
  expect(await visibility(other.contact.id)).toBe(0);
});

test('RF-KOM-002d D7/D8/D16 comprovação de pendência pertence exclusivamente ao ciclo original', async () => {
  const o = await rejected();
  await send(o, 'later', 'valid', o.after);
  const a2 = await value(`select id from incoming_analyses where account_id='${o.a}' and cycle=2`);
  const other = await value(`insert into contacts(account_id,user_id,phone,name)
    values ('${o.a}','${o.u}','5550003','Fictício reserva') returning id`);
  await db.exec('set role service_role');
  try {
    await expect(db.exec(`insert into incoming_pending_contacts(account_id,contact_id,origin_analysis_id)
      values ('${o.a}','${other}','${a2}')`)).rejects.toMatchObject({code:'23514'});
  } finally { await db.exec('reset role'); }
});
