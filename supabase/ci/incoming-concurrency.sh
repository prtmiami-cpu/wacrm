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
  for migration in supabase/migrations/0[0-8][0-9]_*.sql; do cat "$migration"; echo; done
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
