#!/usr/bin/env bash
# Phase 05 concurrency check: N sessions submit an account for the SAME user and network at the same moment.
# Expected: exactly 1 succeeds, N-1 fail with network_slot_already_used, 1 live row, 1 history row.
# Usage: PSQL="psql -h /socket/dir -p 54329 -U postgres -d testdb" ./phase05-concurrency.sh [N]
# Runs against a THROW-AWAY database only (it creates and deletes its own test rows).
set -u
N="${1:-12}"; PSQL="${PSQL:?set PSQL to a psql command line for a scratch database}"
U=00000000-0000-0000-0000-0000000005c1; NET=00000000-0000-0000-0000-0000000005c2
$PSQL -q -c "insert into auth.users (id,email) values ('$U','conc@example.test') on conflict do nothing;
             insert into public.networks (id,name,slug,sort_order,min_public_posts) values ('$NET','P5 Conc','p5-conc',990,0) on conflict do nothing;" >/dev/null
OUT=$(mktemp -d)
for i in $(seq 1 "$N"); do
  ( $PSQL -At -c "set role authenticated; set \"request.jwt.claims\" to '{\"sub\":\"$U\",\"role\":\"authenticated\"}'; select public.submit_network_account('$NET','conc_user_$i',null,true,true);" >"$OUT/$i.out" 2>"$OUT/$i.err"; ) &
done
wait
OK=$(grep -l -E '^[0-9a-f-]{36}$' "$OUT"/*.out 2>/dev/null | wc -l)
SLOT=$(grep -l "network_slot_already_used" "$OUT"/*.err 2>/dev/null | wc -l)
LIVE=$($PSQL -At -c "select count(*) from public.user_network_accounts where user_id='$U' and network_id='$NET' and status in ('pending','manual_review','verified')")
HIST=$($PSQL -At -c "select count(*) from public.network_account_events where user_id='$U' and network_id='$NET'")
echo "sessions=$N succeeded=$OK slot_refused=$SLOT live_rows=$LIVE history_rows=$HIST"
# clean up (test rows are append-only protected, so use a replica-role truncate-free delete in a scratch DB)
$PSQL -q -c "set session_replication_role = replica; delete from public.network_account_events where user_id='$U'; delete from public.user_network_accounts where user_id='$U'; delete from public.networks where id='$NET'; delete from auth.users where id='$U';" >/dev/null 2>&1
rm -rf "$OUT"
if [ "$OK" = 1 ] && [ "$LIVE" = 1 ] && [ "$HIST" = 1 ] && [ "$SLOT" = $((N-1)) ]; then echo "RESULT: PASS"; else echo "RESULT: FAIL"; exit 1; fi
