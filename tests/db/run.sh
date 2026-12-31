#!/usr/bin/env bash
# Usage: PGHOST=127.0.0.1 PGPORT=55439 PGUSER=postgres bash tests/db/run.sh jobs|accounts|race
# Uses only a new throwaway database named wp_test_<suite>.
set -euo pipefail
suite="$1"; db="wp_test_$suite"; export PGOPTIONS="-c client_min_messages=notice"
psql -qd postgres -c "drop database if exists $db" -c "create database $db" 2>/dev/null
{ cat tests/db/00_supabase_stub.sql; cat supabase/migrations/*.sql; } | psql -qd "$db" -v ON_ERROR_STOP=1 >/dev/null 2>"${TMPDIR:-/tmp}/$db.log" || { grep -m5 ERROR "${TMPDIR:-/tmp}/$db.log"; exit 1; }
if [ "$suite" != race ]; then psql -qAtd "$db" -f "tests/db/$suite.test.sql" 2>&1 | grep -E 'ok -|FAILED|ERROR'; exit "${PIPESTATUS[0]}"; fi
psql -qAtd "$db" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
\i tests/db/helpers.sql
select t.person('ada@x.ng','Ada'),t.person('a@x.ng','A'),t.person('b@x.ng','B');
select t.shop('a@x.ng','A Cuts','Barber','ng-osun-osogbo',true),t.shop('b@x.ng','B Cuts','Barber','ng-osun-osogbo',true);
select t.login('ada@x.ng'); select public.create_job_post(t.job('barber','ng-osun-osogbo','I need a clean low cut at home'));
select t.login('a@x.ng'); select public.save_job_offer((select id from job_posts),(select id from businesses where name='A Cuts'),100,'Offer from A',now()+interval '3 hours');
select t.login('b@x.ng'); select public.save_job_offer((select id from job_posts),(select id from businesses where name='B Cuts'),100,'Offer from B',now()+interval '3 hours');
SQL
accept(){ psql -qAtd "$db" -c "begin; select t.login('ada@x.ng'); select public.accept_job_offer((select o.id from job_offers o join businesses b on b.id=o.business_id where b.name='$1 Cuts')); select pg_sleep(1); commit;" 2>&1 | grep -E 'reference|ERROR' || true; }
accept A & accept B & wait
result=$(psql -qAtd "$db" -c "select (select count(*) from job_offers where status='accepted')||'/'||(select count(*) from bookings)")
[ "$result" = 1/1 ] && echo "ok - two simultaneous accepts: one offer accepted, one booking" || { echo "FAILED: $result"; exit 1; }
