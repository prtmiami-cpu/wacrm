#!/usr/bin/env bash
# RF-KOM-001-T04/T05/T07. PGlite serializa consultas. Aqui cada entrega
# usa uma conexão PostgreSQL independente, sem acesso à rede ou produção.
set -euo pipefail
cd "$(dirname "$0")/../.."
container=$(docker run -d --rm --network none -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg16)
trap 'docker stop -t 1 "$container" >/dev/null' EXIT
query() {
  docker exec -i "$container" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$@"
}
for _ in {1..60}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
{ echo 'set client_min_messages=warning;'; cat supabase/ci/incoming-fixture.sql
  for migration in supabase/migrations/0[0-8][0-9]_*.sql supabase/migrations/09[01234567]_*.sql; do cat "$migration"; echo; done
} | query >/dev/null

user_id=$(query -c "insert into auth.users(email) values('inbound@example.invalid') returning id")
account=$(query -c "select account_id from profiles where user_id='$user_id'")
query -c "insert into contacts(account_id,user_id,name,phone)
  select '$account','$user_id','Test'||i,'555000'||i from generate_series(1,2)i;
  insert into conversations(account_id,user_id,contact_id)
  select '$account','$user_id',id from contacts where account_id='$account'"

send() {
  query -c "begin; set role service_role;
    insert into messages(conversation_id,sender_type,message_id,inbound_channel)
    select v.id,'customer','$2','whatsapp' from conversations v join contacts c on c.id=v.contact_id
    where c.account_id='$account' and c.name='Test$1'
    on conflict(conversation_id,message_id) do nothing;
    select pg_sleep($3); commit;" >/dev/null
}

# Manter a primeira transação aberta enquanto as outras chegam.
send 1 msg1 2 & first=$!
send 1 msg2 1 & second=$!
send 2 msg3 1 & other=$!
send 1 msg1 1 & replay=$!
for pid in "$first" "$second" "$other" "$replay"; do wait "$pid"; done
result=$(query -c "select
  (select count(*) from pipelines where account_id='$account'),
  (select count(*) from deals where account_id='$account'),
  (select count(distinct contact_id) from deals where account_id='$account'),
  (select count(*) from messages join conversations on conversation_id=conversations.id where account_id='$account'),
  (select count(*) from deal_stage_events where account_id='$account')")
echo "RF-KOM-001-T04/T05/T07 pipelines|deals|contacts_with_deal|messages|events: $result"
test "$result" = '1|2|2|3|2'

# RF-KOM-002-T03. Cada decisão usa uma sessão independente. Esperar pelo
# pg_sleep após o bloqueio garante que o primeiro pedido está em andamento.
decide() {
  query -c "begin; set role authenticated; set request.jwt.claim.sub='$user_id';
    select decide_incoming('$account','$1','$2')->>'status'; select pg_sleep($3); commit;"
}
for winner in accept reject; do
  if [ "$winner" = accept ]; then n=1; loser=reject; status=200
  else n=2; loser=accept; status=204; fi
  deal=$(query -c "select d.id from deals d join contacts c on c.id=d.contact_id where c.name='Test$n'")
  (test "$(decide "$deal" "$winner" 2)" = "$status") & first=$!
  for _ in {1..30}; do
    sleeping=$(query -c "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%$deal%'")
    if [ "$sleeping" = 1 ]; then break; fi
    sleep 0.05
  done
  test "$sleeping" = 1
  test "$(decide "$deal" "$loser" 0)" = 409
  wait "$first"
  test "$(query -c "select action from incoming_decisions where deal_id='$deal'")" = "$winner"
  echo "RF-KOM-002-T03 $winner=$status $loser=409"
done

# RF-KOM-002-T10. Duas mensagens e uma reentrega, sem contato prévio.
ingest() {
  query -c "begin; set role service_role;
    select ingest_chat_message('$account','$user_id','{\"name\":\"New\",\"phone\":\"999\"}',
      '{\"inbound_channel\":\"whatsapp\",\"message_id\":\"$1\",\"content_type\":\"text\"}');
    select pg_sleep(0.5); commit;" >/dev/null
}
ingest first & first=$!
ingest second & second=$!
ingest first & replay=$!
for pid in "$first" "$second" "$replay"; do wait "$pid"; done
counts=$(query -c "select count(distinct c.id),count(distinct v.id),count(distinct m.id),count(distinct d.id)
  from contacts c join conversations v on v.contact_id=c.id join messages m on m.conversation_id=v.id
  join deals d on d.contact_id=c.id where c.phone='999'")
echo "RF-KOM-002-T10 contacts|conversations|messages|deals: $counts"
test "$counts" = '1|1|2|1'
visibility() {
  query -c "select count(*) from visible_contacts where account_id='$account' and phone='999'"
}
test "$(visibility)" = 0
test "$(query -c "select count(*) from incoming_pending_contacts where account_id='$account'")" = 1
# RF-KOM-001a-T14. Contato com um negócio aberto e sem ingresso processado.
query -c "insert into contacts(account_id,user_id,name,phone)
    values ('$account','$user_id','Test3','5550003');
  insert into conversations(account_id,user_id,contact_id)
    select '$account','$user_id',id from contacts where account_id='$account' and name='Test3';
  insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
    select '$account','$user_id',c.id,p.id,s.id,'Pedido' from contacts c
    join pipelines p on p.account_id=c.account_id join pipeline_stages s on s.pipeline_id=p.id
    where c.name='Test3' and c.account_id='$account' and s.kind='normal' limit 1"
send 3 chat1 1 & first=$!
send 3 chat2 0 & second=$!
send 3 chat1 0 & replay=$!
for pid in "$first" "$second" "$replay"; do wait "$pid"; done
counts=$(query -c "select count(distinct d.id),count(distinct a.id),count(distinct m.id)
  from contacts c join conversations v on v.contact_id=c.id
  join messages m on m.conversation_id=v.id join deals d on d.contact_id=c.id
  left join incoming_analyses a on a.conversation_id=v.id and a.duplicate and a.target_deal_id=d.id
  where c.account_id='$account' and c.name='Test3'")
echo "RF-KOM-001a-T14 deals|duplicates|messages: $counts"
test "$counts" = '1|1|2'
# RF-KOM-001c-T09. Dois ingressos concorrentes e duas escolhas distintas
# baseadas na mesma versão. Só a primeira escolha pode ser persistida.
query -c "insert into contacts(account_id,user_id,name,phone)
    values ('$account','$user_id','Test4','5550004');
  insert into conversations(account_id,user_id,contact_id)
    select '$account','$user_id',id from contacts where account_id='$account' and name='Test4';
  insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
    select '$account','$user_id',c.id,p.id,s.id,'Candidato '||i from contacts c
    join pipelines p on p.account_id=c.account_id join pipeline_stages s on s.pipeline_id=p.id
    cross join generate_series(1,2) i
    where c.name='Test4' and c.account_id='$account' and s.kind='incoming'"
send 4 multi1 1 & first=$!
send 4 multi2 0 & second=$!
wait "$first"
wait "$second"
analysis=$(query -c "select id from incoming_analyses where account_id='$account' and multiple_open
  and duplicate and target_deal_id is null and provisional_deal_id is null")
test -n "$analysis"
pick() {
  query -c "begin; set role authenticated; set request.jwt.claim.sub='$user_id';
    select select_incoming_candidate('$analysis',(select id from deals where title='Candidato $1'
      and account_id='$account'),0); select pg_sleep($2); commit;"
}
(test "$(pick 1 3)" = 1) & first=$!
for _ in {1..40}; do
  sleeping=$(query -c "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%$analysis%'")
  if [ "$sleeping" = 1 ]; then break; fi
  sleep 0.05
done
test "$sleeping" = 1
if failure=$(pick 2 0 2>&1); then exit 1; fi
[[ "$failure" == *stale_selection* ]]
wait "$first"
test "$(pick 1 0)" = 1
test "$(query -c "select count(*) from incoming_selections where analysis_id='$analysis'")" = 1
echo "RF-KOM-001c-T09: uma escolha persistida, conflito para a outra, repetição idempotente"
# RF-KOM-002b-T07 e RF-KOM-002e-T05. Dois destinos concorrentes, com
# confirmação, sem alterar a seleção da 094. O primeiro vínculo é repetível.
source_id=$(query -c "select id from contacts where account_id='$account' and name='Test4'")
chat_id=$(query -c "select conversation_id from incoming_analyses where id='$analysis'")
destination_id=$(query -c "select id from contacts where account_id='$account' and name='Test3'")
target=$(query -c "select id from deals where account_id='$account' and contact_id='$destination_id'")
alternative=$(query -c "insert into deals(account_id,user_id,contact_id,pipeline_id,stage_id,title)
  select account_id,user_id,contact_id,pipeline_id,stage_id,'Alternativa' from deals where id='$target' returning id")
link_chat() {
  query -c "begin; set role authenticated; set request.jwt.claim.sub='$user_id';
    select link_incoming('$account','$chat_id','$analysis','$1',$2,'$source_id','$destination_id',true)->>'status';
    select pg_sleep($3); commit;"
}
wait_link() {
  for _ in {1..40}; do
    if [ "$(query -c "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%$analysis%'")" = 1 ]; then return; fi
    sleep 0.05
  done
  return 1
}
(test "$(link_chat "$target" 1 3)" = 200) & first=$!
wait_link
test "$(link_chat "$alternative" 1 0)" = 409
wait "$first"
test "$(link_chat "$target" 1 0)" = 200
test "$(query -c "select count(*) from incoming_analyses where id='$analysis' and linked_deal_id='$target'
  and distinct_confirmed and released_contact_id='$source_id' and destination_contact_id='$destination_id'
  and selection_version=1")" = 1
echo "RF-KOM-002b-T07 / RF-KOM-002e-T05 link=200 outro=409 repetição=200"

# RF-KOM-002b-T08. Um vínculo disputa o provisório com a recusa.
source_id=$(query -c "select id from contacts where phone='999' and account_id='$account'")
chat_id=$(query -c "select id from conversations where contact_id='$source_id' and account_id='$account'")
analysis=$(query -c "select id from incoming_analyses where conversation_id='$chat_id'")
old=$(query -c "select provisional_deal_id from incoming_analyses where id='$analysis'")
(test "$(link_chat "$target" 0 3)" = 200) & first=$!
wait_link
test "$(visibility)" = 0
test "$(decide "$old" reject 0)" = 409
wait "$first"
test "$(query -c "select action from incoming_decisions where account_id='$account' and deal_id='$old'")" = link
echo "RF-KOM-002b-T08 link=200 reject=409"
test "$(visibility)" = 1
echo "RF-KOM-002c-T15 concurrent ingestion and link: hidden until commit, visible after"
query < supabase/ci/verify-schema.sql
query < supabase/ci/tenant-write-checks.sql
