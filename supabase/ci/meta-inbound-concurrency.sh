#!/usr/bin/env bash
# RF-KOM-002d D12/D17/D18: independent PostgreSQL connections and restart.
# Only a fresh, network-isolated, disposable container. No pulling an image,
# connecting to any existing database, or using credentials from the project.
set -euo pipefail
cd "$(dirname "$0")/../.."
if ! command -v docker >/dev/null || ! docker image inspect pgvector/pgvector:pg16 >/dev/null 2>&1; then
  echo 'SKIP: local PostgreSQL 16+vector image unavailable (no image pull)' >&2
  exit 77
fi
container=$(docker run --pull=never -d --network none -e POSTGRES_PASSWORD=synthetic-local-test pgvector/pgvector:pg16)
trap 'docker rm -f "$container" >/dev/null' EXIT
query() {
  docker exec -i "$container" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$@"
}
ready() {
  for _ in {1..60}; do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then return; fi
    sleep 1
  done
  echo 'PostgreSQL not ready' >&2
  exit 1
}
ready
{ echo 'set client_min_messages=warning;'; cat supabase/ci/incoming-fixture.sql
  for migration in supabase/migrations/0[0-9][0-9]_*.sql supabase/migrations/10[012]_*.sql; do
    cat "$migration"; echo
  done
} | query >/dev/null
user_id=$(query -c "insert into auth.users(email) values('queue-test@example.invalid') returning id")
account=$(query -c "select account_id from profiles where user_id='$user_id'")
worker1=$(query -c 'select gen_random_uuid()')
worker2=$(query -c 'select gen_random_uuid()')
# Synthetic identifiers only.
enqueue() {
  query -c "begin; set role service_role;
    select enqueue_meta('$account','whatsapp','$1','$2','{}',clock_timestamp());
    select pg_sleep($3); commit;"
}
wait_sleep() {
  for _ in {1..80}; do
    if [ "$(query -c "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%$1%'")" = 1 ]; then return; fi
    sleep 0.05
  done
  echo 'Could not observe held transaction' >&2
  exit 1
}
# Hold the first enqueue open; replay and second event arrive concurrently.
enqueue shared head 3 >/dev/null & first=$!
wait_sleep 'enqueue_meta'
enqueue shared head 0 >/dev/null & replay=$!
enqueue shared tail 0 >/dev/null & tail=$!
for pid in "$first" "$replay" "$tail"; do wait "$pid"; done
test "$(query -c "select string_agg(event_key,',' order by queue_position) from meta_inbound_events where account_id='$account'")" = 'head,tail'
independent=$(enqueue independent separate 0)
head_id=$(query -c "select id from meta_inbound_events where event_key='head'")
tail_id=$(query -c "select id from meta_inbound_events where event_key='tail'")
# Two concurrent workers: second may claim independent flow only, never
# another copy of head nor a later position while the first holds a row lock.
(query -c "begin; set role service_role; select id from claim_meta('$worker1',1,120);
  select pg_sleep(3); commit;" | grep -qx "$head_id") & first=$!
wait_sleep 'claim_meta'
test "$(query -c "set role service_role; select id from claim_meta('$worker2',100,120)")" = "$independent"
wait "$first"
test -z "$(query -c "set role service_role; select id from claim_meta('$worker2',100,120)")"
reservation=$(query -c "select reservation_id from meta_inbound_events where id='$head_id'")
# Expire only the synthetic reservation; a stale completion fails before
# replacement as well as after the replacement was issued.
query -c "update meta_inbound_events set reserved_until=clock_timestamp()-interval '1 second' where id='$head_id'"
test "$(query -c "set role service_role; select finish_meta('$head_id','$worker1','$reservation',true)")" = f
new_reservation=$(query -c "set role service_role; select reservation_id from claim_meta('$worker2',1,120)")
test "$reservation" != "$new_reservation"
test "$(query -c "set role service_role; select finish_meta('$head_id','$worker1','$reservation',true)")" = f
test "$(query -c "set role service_role; select finish_meta('$head_id','$worker2','$new_reservation',true)")" = t
# Committed tail survives a complete stop/start of the isolated PostgreSQL.
docker stop -t 10 "$container" >/dev/null
docker start "$container" >/dev/null
ready
test "$(query -c "set role service_role; select id from claim_meta('$worker1',1,120)")" = "$tail_id"
echo 'RF-KOM-002d D12/D17: durable enqueue/replay, independent workers, stale lease, PostgreSQL restart PASS'

# D20: use the same disposable server for a race between effective refusal
# and a subsequent inbound transaction. The independent connection cannot
# pass the shared lock until the decision commits. No production connections.
test "$(query -c 'show track_commit_timestamp')" = off
send_cycle() {
  query -c "set role service_role;
    select ingest_chat_message('$account','$user_id',
      jsonb_build_object('phone','5550001','name','Synthetic cycle'),
      jsonb_build_object('inbound_channel','whatsapp','message_id','$1',
        'content_type','text','content_text','synthetic','created_at',clock_timestamp(),
        'inbound_time_status','valid','inbound_time_source','provider',
        'inbound_occurred_at',($2)::timestamptz))" >/dev/null
}
send_cycle cycle-origin 'clock_timestamp()'
deal_id=$(query -c "select provisional_deal_id from incoming_analyses where account_id='$account' and cycle=1")
test -n "$deal_id"
earlier=$(query -c 'select clock_timestamp()')
(
  query -c "begin; set constraints all immediate;
    set request.jwt.claim.sub='$user_id'; set role authenticated;
    select decide_incoming('$account','$deal_id','reject')->>'status';
    select pg_sleep(3); commit;" | grep -qx 204
) & rejecting=$!
wait_sleep 'decide_incoming'
# The older arrival competes with a transaction that has already recorded
# effective decision time and still owns the shared lock.
send_cycle cycle-before "'$earlier'" & inbound=$!
wait "$rejecting" "$inbound"
test "$(query -c "select count(*) from incoming_analyses where account_id='$account'")" = 1
cutoff=$(query -c "select effective_rejected_at::text from incoming_decisions where deal_id='$deal_id'")
send_cycle cycle-equal "'$cutoff'"
test "$(query -c "select count(*) from incoming_analyses where account_id='$account'")" = 1
send_cycle cycle-after "'$cutoff'::timestamptz + interval '1 microsecond'" & a=$!
send_cycle cycle-after-replay "'$cutoff'::timestamptz + interval '2 microseconds'" & b=$!
wait "$a" "$b"
test "$(query -c "select count(*) from incoming_analyses where account_id='$account'")" = 2
test "$(query -c "select count(*) from incoming_analyses where account_id='$account' and cycle=2 and predecessor_id is not null")" = 1
echo 'RF-KOM-002d D20: independent refusal/ingestion transactions with immediate constraints and tracking off PASS'

# D14: a mensagem originada entre a operação de recusa e o COMMIT é
# elegível, mas a ingestão só pode concluir após a confirmação da decisão.
deal_id=$(query -c "select provisional_deal_id from incoming_analyses where account_id='$account' and cycle=2")
(
  query -c "begin; set constraints all immediate;
    set request.jwt.claim.sub='$user_id'; set role authenticated;
    select decide_incoming('$account','$deal_id','reject')->>'status';
    select pg_sleep(4); commit;" | grep -qx 204
) & rejecting=$!
wait_sleep 'decide_incoming'
between=$(query -c 'select clock_timestamp()')
send_cycle cycle-between "'$between'" & inbound=$!
wait_lock() {
  for _ in {1..60}; do
    if [ "$(query -c "select count(*) from pg_stat_activity where pid<>pg_backend_pid() and wait_event_type='Lock' and query like '%$1%'")" = 1 ]; then return; fi
    sleep 0.05
  done
  return 1
}
wait_lock 'cycle-between'
test "$(query -c "select count(*) from incoming_analyses where account_id='$account'")" = 2
wait "$rejecting" "$inbound"
test "$(query -c "select count(*) from incoming_analyses where account_id='$account' and cycle=3 and predecessor_id is not null")" = 1
echo 'RF-KOM-002d D14: posterior à operação, anterior à confirmação, somente após COMMIT PASS'

# Disputa tripla real: vínculo aguarda destino; recusa e ingresso chegam.
# A hierarquia de locks deve impedir deadlock entre contato, análise e fluxo.
race_send() {
  query -c "set role service_role;
    select ingest_chat_message('$account','$user_id','{\"phone\":\"5550002\",\"name\":\"Synthetic race\"}',
      jsonb_build_object('inbound_channel','whatsapp','message_id','$1','content_type','text',
        'inbound_time_status','valid','inbound_time_source','provider','inbound_occurred_at',clock_timestamp()))" >/dev/null
}
race_send race-origin
race_contact=$(query -c "select id from contacts where account_id='$account' and phone='5550002'")
race_chat=$(query -c "select id from conversations where account_id='$account' and contact_id='$race_contact'")
race_analysis=$(query -c "select id from incoming_analyses where account_id='$account' and conversation_id='$race_chat'")
race_deal=$(query -c "select provisional_deal_id from incoming_analyses where id='$race_analysis'")
race_target=$(query -c "insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,title,status)
  select '$account','$user_id',p.id,s.id,'$race_contact','Synthetic target','open'
  from pipelines p join pipeline_stages s on s.pipeline_id=p.id where p.account_id='$account' and s.kind='normal'
  order by s.position limit 1 returning id")
query -c "begin; select id from deals where id='$race_target' for update;
  select pg_sleep(5); commit;" >/dev/null & blocker=$!
wait_sleep "$race_target"
(
  query -c "set request.jwt.claim.sub='$user_id'; set role authenticated;
    select link_incoming('$account','$race_chat','$race_analysis','$race_target',0,'$race_contact','$race_contact',false)->>'status';" | grep -qx 200
) & linking=$!
wait_lock 'link_incoming'
(
  query -c "set request.jwt.claim.sub='$user_id'; set role authenticated;
    select decide_incoming('$account','$race_deal','reject')->>'status';" | grep -qx 409
) & rejecting=$!
wait_lock "$race_deal"
race_send race-next & inbound=$!
wait_lock 'race-next'
for pid in "$blocker" "$linking" "$rejecting" "$inbound"; do wait "$pid"; done
test "$(query -c "select count(*) from messages where conversation_id='$race_chat'")" = 2
test "$(query -c "select count(*) from incoming_analyses where conversation_id='$race_chat' and linked_deal_id='$race_target'")" = 1
test "$(query -c "select action from incoming_decisions where deal_id='$race_deal'")" = link
echo 'RF-KOM-002d D20: concurrent link=200 reject=409 and ingestion persisted, no 40P01 PASS'
