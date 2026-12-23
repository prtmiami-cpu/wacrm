import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'wacrm-meta-queue-'));
let db = new PGlite(dir, { extensions: { uuid_ossp, vector } });
const uuid = () => crypto.randomUUID();
const received = '2026-12-22T12:00:00Z';

interface Owner {
  user: string;
  account: string;
}
interface Reservation {
  id: string;
  account_id: string;
  channel: string;
  flow_key: string;
  event_key: string;
  payload: { synthetic: boolean };
  received_at: Date;
  worker_id: string;
  reservation_id: string;
  reserved_until: Date;
  attempts: number;
  total_attempts: number;
  max_attempts: number;
}

beforeAll(async () => {
  await db.exec(readFileSync('supabase/ci/incoming-fixture.sql', 'utf8'));
  for (const file of readdirSync('supabase/migrations').sort()) {
    // The invitation guard in 102 covers every preceding migration.
    if (file.endsWith('.sql') && Number(file.slice(0, 3)) <= 102) {
      await db.exec(readFileSync('supabase/migrations/' + file, 'utf8'));
    }
  }
}, 90000);

afterAll(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function owner(): Promise<Owner> {
  const user = uuid();
  await db.query('insert into auth.users(id,email) values ($1,$2)', [
    user,
    user + '@example.invalid',
  ]);
  const account = (
    await db.query<{ account_id: string }>(
      'select account_id from profiles where user_id=$1',
      [user]
    )
  ).rows[0].account_id;
  return { user, account };
}

async function asRole<T>(
  role: 'service_role' | 'authenticated' | 'anon',
  fn: () => Promise<T>,
  user?: string
): Promise<T> {
  await db.exec('set role ' + role);
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      user ?? '',
    ]);
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub','',false)");
  }
}

async function enqueue(
  a: string,
  flow = uuid(),
  key = uuid(),
  channel = 'whatsapp'
) {
  return asRole(
    'service_role',
    async () =>
      (
        await db.query<{ id: string }>(
          'select enqueue_meta($1,$2,$3,$4,$5,$6) as id',
          [a, channel, flow, key, JSON.stringify({ synthetic: true }), received]
        )
      ).rows[0].id
  );
}

async function claim(worker = uuid(), limit = 1): Promise<Reservation[]> {
  return asRole(
    'service_role',
    async () =>
      (
        await db.query<Reservation>('select * from claim_meta($1,$2,120)', [
          worker,
          limit,
        ])
      ).rows
  );
}

async function finish(r: Reservation, success = true, error?: string) {
  return asRole(
    'service_role',
    async () =>
      (
        await db.query<{ done: boolean }>(
          'select finish_meta($1,$2,$3,$4,$5) as done',
          [r.id, r.worker_id, r.reservation_id, success, error ?? null]
        )
      ).rows[0].done
  );
}

async function configure(o: Owner, limit: number) {
  return asRole(
    'authenticated',
    () => db.query('select configure_meta_attempts($1,$2)', [o.account, limit]),
    o.user
  );
}

async function resolve(
  o: Owner,
  event: string,
  action: string,
  confirm = false
) {
  return asRole(
    'authenticated',
    async () =>
      (
        await db.query<{ done: boolean }>(
          'select resolve_meta_block($1,$2,$3,$4) as done',
          [event, action, 'synthetic operator decision', confirm]
        )
      ).rows[0].done,
    o.user
  );
}

async function alerts(o: Owner) {
  return asRole(
    'authenticated',
    async () =>
      (
        await db.query<{
          event_id: string;
          error_code: string;
          action: string | null;
          resolved_by: string | null;
          attempts: number;
          total_attempts: number;
          reason: string | null;
        }>(
          'select event_id,error_code,action,resolved_by,attempts,total_attempts,reason from meta_inbound_alerts order by blocked_at'
        )
      ).rows,
    o.user
  );
}

async function closeReady() {
  let rows: Reservation[];
  do {
    rows = await claim(uuid(), 100);
    for (const row of rows) expect(await finish(row)).toBe(true);
  } while (rows.length > 0);
}

test('RF-KOM-002d D12: durable per-account/channel event identity and original payload', async () => {
  const one = await owner(),
    two = await owner();
  const key = uuid(),
    flow = uuid();
  const first = await enqueue(one.account, flow, key);
  expect(await enqueue(one.account, flow, key)).toBe(first);
  expect(await enqueue(two.account, flow, key)).not.toBe(first);
  expect(await enqueue(one.account, flow, key, 'instagram')).not.toBe(first);
  const stored = (
    await db.query<{ payload: object; status: string }>(
      'select payload,status from meta_inbound_events where id=$1',
      [first]
    )
  ).rows[0];
  expect(stored).toEqual({ payload: { synthetic: true }, status: 'pending' });
  // A conflicting flow cannot overwrite the accepted identity.
  await expect(enqueue(one.account, uuid(), key)).rejects.toMatchObject({
    code: '23505',
  });
  await closeReady();
});

test('RF-KOM-002d D12: webhook batch rollback is atomic; valid batch preserves order', async () => {
  const o = await owner(),
    flow = uuid();
  const one = {
    account: o.account,
    channel: 'whatsapp',
    flow,
    event_key: uuid(),
    payload: { synthetic: true },
    received_at: received,
  };
  const two = { ...one, event_key: uuid(), payload: null };
  const submit = (events: unknown[]) =>
    asRole('service_role', () =>
      db.query<{ id: string }>('select enqueue_meta_batch($1) as id', [
        JSON.stringify(events),
      ])
    );
  await expect(submit([one, two])).rejects.toMatchObject({ code: '22023' });
  expect(
    (
      await db.query('select id from meta_inbound_events where account_id=$1', [
        o.account,
      ])
    ).rows
  ).toHaveLength(0);
  const accepted = (
    await submit([one, { ...two, payload: { synthetic: true } }])
  ).rows;
  expect(accepted).toHaveLength(2);
  const [head] = await claim();
  expect(head.id).toBe(accepted[0].id);
  expect(await claim()).toHaveLength(0);
  expect(await finish(head)).toBe(true);
  const [tail] = await claim();
  expect(tail.id).toBe(accepted[1].id);
  expect(await finish(tail)).toBe(true);
});

test('RF-KOM-002d D12: durable storage close and re-open recovers a received event', async () => {
  const o = await owner();
  const event = await enqueue(o.account);
  await db.close();
  db = new PGlite(dir, { extensions: { uuid_ossp, vector } });
  const [res] = await claim();
  expect(res.id).toBe(event);
  expect(res.payload).toEqual({ synthetic: true });
  expect(new Date(res.received_at).toISOString()).toBe(
    new Date(received).toISOString()
  );
  expect(await finish(res)).toBe(true);
});

test('RF-KOM-002d D12: an independent worker process recovers a persisted reception', async () => {
  const o = await owner();
  const event = await enqueue(o.account);
  await db.close();
  try {
    const worker = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { PGlite } from '@electric-sql/pglite';
      import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
      import { vector } from '@electric-sql/pglite-pgvector';
      const db = new PGlite(process.argv[1], { extensions: { uuid_ossp, vector } });
      await db.exec('set role service_role');
      const result = await db.query('select * from claim_meta($1,1,120)', [crypto.randomUUID()]);
      const row = result.rows[0];
      if (!row || row.id !== process.argv[2] || row.payload.synthetic !== true) throw new Error('Reception not recovered');
      const finished = await db.query('select finish_meta($1,$2,$3,true) done', [row.id,row.worker_id,row.reservation_id]);
      if (!finished.rows[0].done) throw new Error('Cannot finish recovered item');
      await db.close();
      console.log('independent process recovered persisted event');
    `, dir, event], { encoding: 'utf8', timeout: 20000, env: { NODE_ENV: "test", PATH:process.env.PATH, HOME:process.env.HOME } });
    expect(worker.error).toBeUndefined();
    expect(worker.status, worker.stderr).toBe(0);
    expect(worker.stdout).toContain('independent process recovered persisted event');
  } finally {
    db = new PGlite(dir, { extensions: { uuid_ossp, vector } });
  }
  const rows = await db.query<{ status: string }>('select status from meta_inbound_events where id=$1', [event]);
  expect(rows.rows[0].status).toBe('completed');
}, 30000);

test('RF-KOM-002d D17: only a matching worker and reservation may finalize once', async () => {
  const o = await owner();
  const event = await enqueue(o.account);
  const [res] = await claim();
  expect(res.id).toBe(event);
  expect(await finish({ ...res, worker_id: uuid() })).toBe(false);
  expect(await finish({ ...res, reservation_id: uuid() })).toBe(false);
  expect(await finish({ ...res, id: uuid() })).toBe(false);
  expect(await finish(res)).toBe(true);
  expect(await finish(res)).toBe(false);
  expect(await claim()).toHaveLength(0);
});

test('RF-KOM-002d D17: expired reservation cannot finalize before or after replacement', async () => {
  const o = await owner();
  const event = await enqueue(o.account);
  const [old] = await claim();
  // Synthetic clock fixture: put only the lease deadline in the past.
  await db.query(
    "update meta_inbound_events set reserved_until=clock_timestamp()-interval '1 second' where id=$1",
    [event]
  );
  expect(await finish(old)).toBe(false);
  const [current] = await claim();
  expect(current.id).toBe(event);
  expect(current.attempts).toBe(2);
  expect(current.reservation_id).not.toBe(old.reservation_id);
  expect(await finish(old)).toBe(false);
  expect(await finish(current)).toBe(true);
});

test('RF-KOM-002d D17: transactional rollback does not consume a reservation/finalization', async () => {
  const o = await owner(),
    event = await enqueue(o.account);
  await db.exec('begin');
  const [rolled] = (
    await db.query<Reservation>('select * from claim_meta($1,1,120)', [uuid()])
  ).rows;
  await db.exec('rollback');
  expect(rolled.id).toBe(event);
  expect(await finish(rolled)).toBe(false);
  const [res] = await claim();
  expect(res.attempts).toBe(1);
  await db.exec('begin');
  expect(
    (
      await db.query<{ done: boolean }>(
        'select finish_meta($1,$2,$3,true) as done',
        [res.id, res.worker_id, res.reservation_id]
      )
    ).rows[0].done
  ).toBe(true);
  await db.exec('rollback');
  expect(await finish(res)).toBe(true);
});

test('RF-KOM-002d D18: limit/configuration, durable blocked head and independent flows', async () => {
  const o = await owner(),
    separate = await owner();
  await configure(o, 1);
  const flow = uuid();
  const event = await enqueue(o.account, flow);
  const tail = await enqueue(o.account, flow);
  const independent = await enqueue(o.account);
  const other = await enqueue(separate.account, flow);
  const [head] = await claim();
  expect(head.id).toBe(event);
  expect(head.max_attempts).toBe(1);
  expect(await finish(head, false, 'internal_conflict')).toBe(true);
  const blocked = (
    await db.query(
      'select status,payload from meta_inbound_events where id=$1',
      [event]
    )
  ).rows[0];
  expect(blocked).toEqual({ status: 'blocked', payload: { synthetic: true } });
  expect(await alerts(o)).toEqual([
    expect.objectContaining({
      event_id: event,
      error_code: 'internal_conflict',
      action: null,
    }),
  ]);
  expect(await alerts(separate)).toEqual([]);
  const work = await claim(uuid(), 100);
  expect(work.map((r) => r.id)).toEqual([independent, other]);
  for (const r of work) expect(await finish(r)).toBe(true);
  expect(await claim()).toHaveLength(0);
  expect(await resolve(o, event, 'resume')).toBe(true);
  const [fresh] = await claim();
  expect(fresh.id).toBe(event);
  expect(fresh.attempts).toBe(1);
  expect(Number(fresh.total_attempts)).toBe(2);
  expect(await finish(head)).toBe(false);
  expect(await finish(fresh)).toBe(true);
  const [next] = await claim();
  expect(next.id).toBe(tail);
  expect(await finish(next)).toBe(true);
  expect(await alerts(o)).toEqual([
    expect.objectContaining({
      event_id: event,
      action: 'resume',
      resolved_by: o.user,
      reason: 'synthetic operator decision',
    }),
  ]);
});

test('RF-KOM-002d D18: final lease expiry becomes persistent alert, no next event bypass', async () => {
  const o = await owner(),
    flow = uuid();
  await configure(o, 1);
  const event = await enqueue(o.account, flow),
    tail = await enqueue(o.account, flow);
  const [res] = await claim();
  await db.query(
    "update meta_inbound_events set reserved_until=clock_timestamp()-interval '1 second' where id=$1",
    [event]
  );
  expect(await finish(res)).toBe(false);
  expect(await claim()).toHaveLength(0);
  expect(await claim()).toHaveLength(0);
  expect(await alerts(o)).toEqual([
    expect.objectContaining({
      event_id: event,
      error_code: 'lease_expired',
      action: null,
    }),
  ]);
  await expect(resolve(o, event, 'discard', false)).rejects.toMatchObject({
    code: '22023',
  });
  expect(await resolve(o, event, 'discard', true)).toBe(true);
  expect(await resolve(o, event, 'discard', true)).toBe(false);
  expect(await alerts(o)).toEqual([
    expect.objectContaining({
      event_id: event,
      action: 'discard',
      resolved_by: o.user,
    }),
  ]);
  const [next] = await claim();
  expect(next.id).toBe(tail);
  expect(await finish(next)).toBe(true);
  expect(
    (
      await db.query(
        'select status,payload from meta_inbound_events where id=$1',
        [event]
      )
    ).rows[0]
  ).toEqual({ status: 'discarded', payload: { synthetic: true } });
});

test('RF-KOM-002d D18: nonterminal failure preserves event and enforces backoff', async () => {
  const o = await owner(),
    flow = uuid();
  await configure(o, 2);
  const event = await enqueue(o.account, flow);
  const tail = await enqueue(o.account, flow);
  const [first] = await claim();
  expect(await finish(first, false, 'processing_error')).toBe(true);
  expect(await claim()).toHaveLength(0);
  expect(await alerts(o)).toHaveLength(0);
  await db.query(
    "update meta_inbound_events set available_at=clock_timestamp()-interval '1 second' where id=$1",
    [event]
  );
  const [second] = await claim();
  expect(second.id).toBe(event);
  expect(second.attempts).toBe(2);
  expect(await finish(second)).toBe(true);
  const [next] = await claim();
  expect(next.id).toBe(tail);
  expect(await finish(next)).toBe(true);
});

test('RF-KOM-002d D18: authorization, cross-account isolation, read-only and private payload', async () => {
  const o = await owner(),
    unrelated = await owner(),
    viewer = await owner();
  await db.query(
    "update profiles set account_id=$1,account_role='viewer' where user_id=$2",
    [o.account, viewer.user]
  );
  await configure(o, 1);
  const event = await enqueue(o.account);
  const [res] = await claim();
  expect(await finish(res, false, 'invalid_event')).toBe(true);
  expect(await resolve(unrelated, event, 'discard', true)).toBe(false);
  expect(await resolve(viewer, event, 'resume')).toBe(false);
  expect(await alerts(viewer)).toHaveLength(0);
  await expect(
    asRole(
      'authenticated',
      () => db.query('select payload from meta_inbound_events'),
      o.user
    )
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    asRole(
      'authenticated',
      () =>
        db.query("update meta_inbound_alerts set reason='synthetic change'"),
      o.user
    )
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    asRole(
      'authenticated',
      () => db.query('select * from claim_meta($1,1,120)', [uuid()]),
      o.user
    )
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    asRole('anon', () => db.query('select * from meta_inbound_alerts'))
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    asRole('service_role', () =>
      db.query(
        "select resolve_meta_block($1,'resume','synthetic operator decision',false)",
        [event]
      )
    )
  ).rejects.toMatchObject({ code: '42501' });
  await db.query("update accounts set plan_status='canceled' where id=$1", [
    o.account,
  ]);
  expect(await resolve(o, event, 'resume')).toBe(false);
  await expect(configure(o, 2)).rejects.toMatchObject({ code: '42501' });
  await db.query("update accounts set plan_status='active' where id=$1", [
    o.account,
  ]);
  expect(await resolve(o, event, 'discard', true)).toBe(true);
  expect(await alerts(o)).toEqual([
    expect.objectContaining({
      event_id: event,
      action: 'discard',
      resolved_by: o.user,
    }),
  ]);
});

test('RF-KOM-002d D18: repeated block incidents preserve both human decisions', async () => {
  const o = await owner(),
    flow = uuid();
  await configure(o, 1);
  const event = await enqueue(o.account, flow);
  const [first] = await claim();
  expect(await finish(first, false, 'invalid_event')).toBe(true);
  expect(await resolve(o, event, 'resume')).toBe(true);
  const [second] = await claim();
  expect(await finish(second, false, 'processing_error')).toBe(true);
  expect(await resolve(o, event, 'discard', true)).toBe(true);
  const incidents = await alerts(o);
  expect(incidents).toHaveLength(2);
  expect(incidents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        event_id: event,
        action: 'resume',
        total_attempts: 1,
      }),
      expect.objectContaining({
        event_id: event,
        action: 'discard',
        total_attempts: 2,
      }),
    ])
  );
});

test('RF-KOM-002d D12: invite redemption does not delete an account with only Meta reception data', async () => {
  const o = await owner(),
    host = await owner(),
    token = uuid();
  const event = await enqueue(o.account);
  await db.query(
    "insert into account_invitations(account_id,token_hash,role,expires_at) values ($1,$2,'agent',now()+interval '1 day')",
    [host.account, token]
  );
  await expect(
    asRole(
      'authenticated',
      () => db.query('select redeem_invitation($1)', [token]),
      o.user
    )
  ).rejects.toMatchObject({ code: '23505' });
  expect(
    (
      await db.query('select account_id from profiles where user_id=$1', [
        o.user,
      ])
    ).rows
  ).toEqual([{ account_id: o.account }]);
  expect(
    (
      await db.query(
        'select accepted_at from account_invitations where token_hash=$1',
        [token]
      )
    ).rows
  ).toEqual([{ accepted_at: null }]);
  expect(
    (
      await db.query('select status from meta_inbound_events where id=$1', [
        event,
      ])
    ).rows
  ).toEqual([{ status: 'pending' }]);
  await closeReady();
});
