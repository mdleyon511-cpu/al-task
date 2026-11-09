#!/usr/bin/env bash
# Two-session concurrency checks for Phase 02 (real, separate database sessions) with PASS/FAIL assertions.
#
# !!! RUN ONLY AGAINST A DISPOSABLE, FRESHLY BUILT DATABASE (all migrations + seed.sql applied) !!!
# It COMMITS fixture rows (ids prefixed 'cc'), so it refuses to run twice on the same database.
# It must NEVER be pointed at the hosted Supabase project: it refuses hosts that look like Supabase and
# requires CONFIRM_DISPOSABLE_DB=yes.
#
#   CONFIRM_DISPOSABLE_DB=yes \
#   PSQL="psql -h /path/to/socket -p 5432 -U postgres -d disposable_db" \
#     bash supabase/tests/manual/two-session-concurrency.sh
#
# Per scenario: session A takes a row lock and keeps its transaction open for HOLD seconds, session B starts
# 1 s later. The script checks (a) both psql processes exit 0, (b) A did not wait and B waited at least
# MIN_WAIT seconds (proof it really blocked on A's lock), (c) the exact result/error of each session,
# (d) the final reservation / account / campaign state. Exit code is 0 only if every check passes.
set -u
PSQL_BASE=${PSQL:-psql}
case "$PSQL_BASE" in
  *supabase.co*|*supabase.com*|*pooler*) echo "REFUSING: this looks like a hosted Supabase connection."; exit 2;;
esac
if [ "${CONFIRM_DISPOSABLE_DB:-}" != "yes" ]; then
  echo "REFUSING: set CONFIRM_DISPOSABLE_DB=yes to confirm this is a disposable local database (never hosted Supabase)."; exit 2
fi
PSQL="$PSQL_BASE -X -q -t -A -v ON_ERROR_STOP=1"
HOLD=${HOLD:-4}          # seconds session A keeps its transaction open
MIN_WAIT=${MIN_WAIT:-2.0}    # B must have waited at least this long (expected ~HOLD-1)
MAX_A_WAIT=1.5  # A must not have waited
OUT=$(mktemp -d)
FAILS=0

run() { $PSQL "$@"; }
pass() { echo "  PASS: $1"; }
fail() { echo "  FAIL: $1"; FAILS=$((FAILS+1)); }
check_eq() { [ "$2" = "$3" ] && pass "$1 (= $3)" || fail "$1 (got '$2', expected '$3')"; }
result_of() { grep -o 'RESULT: .*' "$1" | head -1 | sed 's/^RESULT: //'; }
wait_of()   { grep -o 'WAITED_SECONDS: [0-9.]*' "$1" | head -1 | sed 's/^WAITED_SECONDS: //'; }
num_ge() { awk -v a="$1" -v b="$2" 'BEGIN{exit !(a+0 >= b+0)}'; }
num_lt() { awk -v a="$1" -v b="$2" 'BEGIN{exit !(a+0 <  b+0)}'; }

# Precondition: fresh database
PRE=$(run -c "select count(*) from public.networks where slug = 'cc-net'") || { echo "REFUSING: cannot query the database (check PSQL / connection)."; exit 2; }
if [ "$PRE" != "0" ]; then
  echo "REFUSING: fixture rows already exist. Build a fresh disposable database and run once."; exit 2
fi
if [ "$(run -c "select count(*) from public.networks")" -lt 20 ]; then
  echo "REFUSING: migrations + seed.sql do not look applied (fewer than 20 networks)."; exit 2
fi

# --- fixture (committed) --------------------------------------------------------------------------------------
run <<'SQL'
insert into auth.users (id, email) values
  ('cc000000-0000-0000-0000-000000000001', 'cc-a@example.test'),
  ('cc000000-0000-0000-0000-000000000002', 'cc-b@example.test'),
  ('cc000000-0000-0000-0000-000000000003', 'cc-c@example.test'),
  ('cc000000-0000-0000-0000-000000000004', 'cc-d@example.test'),
  ('cc000000-0000-0000-0000-0000000000ad', 'cc-adv@example.test')
on conflict do nothing;
insert into public.networks (id, name, slug, sort_order)
  values ('cc000000-0000-0000-0000-0000000000a1', 'CC Net', 'cc-net', 990) on conflict do nothing;
insert into public.services (id, network_id, service_name, service_slug, service_category,
    advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000)
  values ('cc000000-0000-0000-0000-0000000000b1', 'cc000000-0000-0000-0000-0000000000a1', 'CC svc', 'cc-svc', 'c', 10, 7, 3) on conflict do nothing;
insert into public.service_instruction_templates (service_id, title, instructions)
  select 'cc000000-0000-0000-0000-0000000000b1', 'T', 'instructions'
   where not exists (select 1 from public.service_instruction_templates where service_id = 'cc000000-0000-0000-0000-0000000000b1');
-- two workers with a verified account (accounts start pending; verification needs trusted evidence)
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, declared_profile_photo, declared_profile_public)
  select u, 'cc000000-0000-0000-0000-0000000000a1', 'cc_' || right(u::text, 2), 'cc_' || right(u::text, 2), true, true
    from (values ('cc000000-0000-0000-0000-000000000001'::uuid), ('cc000000-0000-0000-0000-000000000002'::uuid)) v(u)
  on conflict do nothing;
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 9, a.normalized_identifier, false, 0
    from public.user_network_accounts a where a.network_id = 'cc000000-0000-0000-0000-0000000000a1' and a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now()
 where network_id = 'cc000000-0000-0000-0000-0000000000a1' and status = 'pending';
select private.apply_wallet_transaction('cc000000-0000-0000-0000-0000000000ad', 'deposit_credit', 10, 0, 'cc-fund', null, null, null, null, '{}')
 where not exists (select 1 from public.wallet_transactions where reference = 'cc-fund' or idempotency_key = 'cc-fund');
do $$
declare v_tx uuid;
begin
  if not exists (select 1 from public.campaigns where id = 'cc000000-0000-0000-0000-0000000000c1') then
    v_tx := private.apply_wallet_transaction('cc000000-0000-0000-0000-0000000000ad', 'campaign_charge', -0.02, 0, 'cc-charge', 'campaign',
              'cc000000-0000-0000-0000-0000000000c1', 'cc', null);
    insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total, budget_total,
        advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot, instructions_snapshot, charge_transaction_id)
      values ('cc000000-0000-0000-0000-0000000000c1', 'cc000000-0000-0000-0000-0000000000ad', 'cc000000-0000-0000-0000-0000000000b1',
        'regular', 'automatic', 'https://cc.example/1', 1, 0.02, 20, 14, 6, 'cc instructions', v_tx);   -- quantity 1: ONE slot
  end if;
end $$;
SQL

session() {   # session <user uuid> <plpgsql statements> <seconds to keep the transaction open>
  local who=$1 body=$2 hold=$3
  cat <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$who","role":"authenticated"}', true) \\g /dev/null
select set_config('cc.t0', clock_timestamp()::text, false) \\g /dev/null
do \$\$ begin
  $body
  raise notice 'RESULT: ok';
exception when others then raise notice 'RESULT: % %', sqlstate, sqlerrm;
end \$\$;
select 'WAITED_SECONDS: ' || round(extract(epoch from clock_timestamp() - current_setting('cc.t0')::timestamptz)::numeric, 1);
select pg_sleep($hold);
commit;
SQL
}

# run_pair <name> <user A> <body A> <user B> <body B>: A holds HOLD s, B starts 1 s later, exit codes recorded.
run_pair() {
  local n=$1
  ( session "$2" "$3" "$HOLD" | $PSQL > "$OUT/${n}a.txt" 2>&1; echo $? > "$OUT/${n}a.rc" ) &
  local pa=$!
  sleep 1
  ( session "$4" "$5" 0 | $PSQL > "$OUT/${n}b.txt" 2>&1; echo $? > "$OUT/${n}b.rc" ) &
  local pb=$!
  wait $pa $pb
  check_eq "$n: session A psql exit code" "$(cat "$OUT/${n}a.rc")" 0
  check_eq "$n: session B psql exit code" "$(cat "$OUT/${n}b.rc")" 0
  local wa wb; wa=$(wait_of "$OUT/${n}a.txt"); wb=$(wait_of "$OUT/${n}b.txt")
  num_lt "${wa:-99}" "$MAX_A_WAIT" && pass "$n: session A did not wait (${wa}s)" || fail "$n: session A waited ${wa:-?}s"
  num_ge "${wb:-0}" "$MIN_WAIT" && pass "$n: session B was blocked by A's lock (${wb}s >= ${MIN_WAIT}s)" || fail "$n: session B did not wait (${wb:-?}s)"
}


# =============================================================================================================
echo "== Scenario 1: two workers race for the LAST slot of a quantity-1 campaign"
run_pair s1 cc000000-0000-0000-0000-000000000001 "perform public.reserve_task('cc000000-0000-0000-0000-0000000000c1');" \
            cc000000-0000-0000-0000-000000000002 "perform public.reserve_task('cc000000-0000-0000-0000-0000000000c1');"
check_eq "s1: A result" "$(result_of "$OUT/s1a.txt")" "ok"
check_eq "s1: B result" "$(result_of "$OUT/s1b.txt")" "23514 campaign_capacity_exhausted"
check_eq "s1: active reservations on the campaign" "$(run -c "select count(*) from public.task_reservations where campaign_id = 'cc000000-0000-0000-0000-0000000000c1' and status = 'active'")" 1
check_eq "s1: the holder is worker A" "$(run -c "select right(worker_id::text, 2) from public.task_reservations where campaign_id = 'cc000000-0000-0000-0000-0000000000c1' and status = 'active'")" 01
check_eq "s1: capacity (submitted + held <= quantity) holds" "$(run -c "select (c.submitted_count + private.campaign_held_slots(c.id) <= c.quantity_total)::text from public.campaigns c where c.id = 'cc000000-0000-0000-0000-0000000000c1'")" true
run -c "update public.task_reservations set status='cancelled', released_at=now(), release_reason='cc-cleanup' where campaign_id='cc000000-0000-0000-0000-0000000000c1' and status='active'" >/dev/null

# =============================================================================================================
echo "== Scenario 2: one worker links two accounts to one network at the same moment"
run_pair s2 cc000000-0000-0000-0000-0000000000ad "perform public.submit_network_account('cc000000-0000-0000-0000-0000000000a1', 'cc_dup_one', null, true, true);" \
            cc000000-0000-0000-0000-0000000000ad "perform public.submit_network_account('cc000000-0000-0000-0000-0000000000a1', 'cc_dup_two', null, true, true);"
check_eq "s2: A result" "$(result_of "$OUT/s2a.txt")" "ok"
check_eq "s2: B result" "$(result_of "$OUT/s2b.txt")" "23505 network_slot_already_used"
check_eq "s2: live accounts of that worker on the network" "$(run -c "select count(*) from public.user_network_accounts where user_id='cc000000-0000-0000-0000-0000000000ad' and network_id='cc000000-0000-0000-0000-0000000000a1' and status in ('pending','manual_review','verified')")" 1
check_eq "s2: the surviving account is A's" "$(run -c "select account_username from public.user_network_accounts where user_id='cc000000-0000-0000-0000-0000000000ad' and network_id='cc000000-0000-0000-0000-0000000000a1' and status in ('pending','manual_review','verified')")" cc_dup_one

# =============================================================================================================
echo "== Scenario 3: two different workers claim the same external account at the same moment"
run_pair s3 cc000000-0000-0000-0000-000000000003 "perform public.submit_network_account('cc000000-0000-0000-0000-0000000000a1', 'cc_same_external', null, true, true);" \
            cc000000-0000-0000-0000-000000000004 "perform public.submit_network_account('cc000000-0000-0000-0000-0000000000a1', 'cc_same_external', null, true, true);"
check_eq "s3: A result" "$(result_of "$OUT/s3a.txt")" "ok"
check_eq "s3: B result" "$(result_of "$OUT/s3b.txt")" "23505 network_account_already_linked"
check_eq "s3: accounts holding the identifier" "$(run -c "select count(*) from public.user_network_accounts where network_id='cc000000-0000-0000-0000-0000000000a1' and normalized_identifier='cc_same_external' and status in ('pending','manual_review','verified')")" 1
check_eq "s3: the owner is worker A" "$(run -c "select right(user_id::text, 2) from public.user_network_accounts where normalized_identifier='cc_same_external'")" 03

# =============================================================================================================
echo "== Scenario 4: submit the LAST slot while another worker tries to reserve it; an EXPIRED unswept reservation holds nothing"
run <<'SQL2'
do $$
declare v_tx uuid;
begin
  if not exists (select 1 from public.campaigns where id = 'cc000000-0000-0000-0000-0000000000c2') then
    v_tx := private.apply_wallet_transaction('cc000000-0000-0000-0000-0000000000ad', 'campaign_charge', -0.02, 0, 'cc-charge-2', 'campaign',
              'cc000000-0000-0000-0000-0000000000c2', 'cc', null);
    insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total, budget_total,
        advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot, instructions_snapshot, charge_transaction_id)
      values ('cc000000-0000-0000-0000-0000000000c2', 'cc000000-0000-0000-0000-0000000000ad', 'cc000000-0000-0000-0000-0000000000b1',
        'regular', 'automatic', 'https://cc.example/2', 1, 0.02, 20, 14, 6, 'cc instructions', v_tx);
  end if;
end $$;
-- worker 3: an already EXPIRED but still status='active' reservation (never swept)
insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at)
  values ('cc000000-0000-0000-0000-0000000000c2', 'cc000000-0000-0000-0000-000000000003', now() - interval '1 hour', now() - interval '30 minutes');
SQL2
S4PRE=$(session cc000000-0000-0000-0000-000000000001 "perform public.reserve_task('cc000000-0000-0000-0000-0000000000c2');" 0 | $PSQL 2>&1)
check_eq "s4: worker 1 can reserve although worker 3's expired row is still 'active'" "$(echo "$S4PRE" | grep -o 'RESULT: .*' | sed 's/^RESULT: //')" "ok"
run_pair s4 cc000000-0000-0000-0000-000000000001 "perform public.submit_task((select id from public.task_reservations where worker_id = 'cc000000-0000-0000-0000-000000000001' and campaign_id = 'cc000000-0000-0000-0000-0000000000c2' and status = 'active'), 'cc/shot-1.png', null);" \
            cc000000-0000-0000-0000-000000000002 "perform public.reserve_task('cc000000-0000-0000-0000-0000000000c2');"
check_eq "s4: A (submit_task) result" "$(result_of "$OUT/s4a.txt")" "ok"
check_eq "s4: B (reserve_task) result" "$(result_of "$OUT/s4b.txt")" "23514 campaign_not_available"
check_eq "s4: campaign state" "$(run -c "select status || '|' || submitted_count from public.campaigns where id = 'cc000000-0000-0000-0000-0000000000c2'")" "completed|1"
check_eq "s4: reservations" "$(run -c "select string_agg(right(worker_id::text, 2) || ':' || status || ':' || coalesce(release_reason, '-'), ',' order by worker_id) from public.task_reservations where campaign_id = 'cc000000-0000-0000-0000-0000000000c2'")" "01:completed:submitted,03:cancelled:campaign_completed"
check_eq "s4: active reservations left" "$(run -c "select count(*) from public.task_reservations where campaign_id = 'cc000000-0000-0000-0000-0000000000c2' and status = 'active'")" 0
check_eq "s4: worker 2 has no reservation row" "$(run -c "select count(*) from public.task_reservations where campaign_id = 'cc000000-0000-0000-0000-0000000000c2' and worker_id = 'cc000000-0000-0000-0000-000000000002'")" 0
check_eq "s4: exactly one submission" "$(run -c "select count(*) from public.task_submissions where campaign_id = 'cc000000-0000-0000-0000-0000000000c2'")" 1

rm -rf "$OUT"
echo
if [ "$FAILS" -eq 0 ]; then echo "ALL CONCURRENCY CHECKS PASSED"; exit 0; else echo "$FAILS CONCURRENCY CHECK(S) FAILED"; exit 1; fi
