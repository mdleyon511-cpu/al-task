#!/usr/bin/env bash
# Verifies the PROPOSED canonical percent-decoding migration on a THROW-AWAY database that already has Phase 02 + Phase 05.
#   PSQL="psql -h /var/lib/altask-pg -p 54329 -U postgres -d altask" ./run-proposed-check.sh
# It inserts its own legacy rows, applies the proposal, checks, rolls the proposal back, checks again, and deletes its rows.
# NEVER run against production. Plain SQL assertions (no pgTAP, no shim). Exit 0 = all PASS.
set -u
: "${PSQL:?set PSQL to a psql command line for a scratch database}"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
q()  { $PSQL -X -At -v ON_ERROR_STOP=1 -c "$1"; }
chk(){ local want="$1" got="$2" what="$3"; if [ "$want" = "$got" ]; then echo "PASS  $what"; else echo "FAIL  $what (want '$want', got '$got')"; FAIL=1; fi; }

q "select 1" >/dev/null || { echo "cannot connect"; exit 2; }
if [ "$(q "select count(*) from pg_proc where proname='p05_pct_decode'")" != "0" ]; then echo "proposal already applied on this database; reset it first"; exit 2; fi

# --- legacy data created BEFORE the proposal (as the Phase 02 function would have stored it) ---
$PSQL -X -q -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000009a1','pc1@example.test'),('00000000-0000-0000-0000-0000000009a2','pc2@example.test'),('00000000-0000-0000-0000-0000000009a3','pc3@example.test') on conflict (id) do nothing;
set role authenticated; set request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000009a1","role":"authenticated"}';
select public.submit_network_account((select id from public.networks where slug='youtube'), null, 'https://www.youtube.com/@%ED%95%9C%EA%B8%80', true, true);
set request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000009a2","role":"authenticated"}';
select public.submit_network_account((select id from public.networks where slug='github'), 'plain-name', null, true, true);
reset role;
SQL
chk "%ed%95%9c%ea%b8%80" "$(q "select normalized_identifier from public.user_network_accounts where user_id='00000000-0000-0000-0000-0000000009a1'")" "before: legacy identifier is stored percent-encoded"

$PSQL -X -q -v ON_ERROR_STOP=1 -f "$DIR/20261117130000_PROPOSED_canonical_percent_decoding.sql" || { echo "FAIL  proposal did not apply"; FAIL=1; }

chk "한글" "$(q "select normalized_identifier from public.user_network_accounts where user_id='00000000-0000-0000-0000-0000000009a1'")" "after: existing identifier backfilled to the decoded form"
chk "plain-name" "$(q "select normalized_identifier from public.user_network_accounts where user_id='00000000-0000-0000-0000-0000000009a2'")" "after: ordinary identifier unchanged"
chk "1" "$(q "select count(*) from private.p05_normalizer_backfill")" "after: exactly one backfill row logged"
chk "한글" "$(q "select private.normalize_network_identifier('한글')")" "decoded input"
chk "한글" "$(q "select private.normalize_network_identifier('https://www.youtube.com/@%ED%95%9C%EA%B8%80')")" "percent-encoded link equals decoded identity"
chk "한글" "$(q "select private.normalize_network_identifier('https://www.youtube.com/@%ed%95%9c%ea%b8%80/')")" "lower-case hex and trailing slash"
chk "foo%zz" "$(q "select private.normalize_network_identifier('foo%ZZ')")" "malformed escape kept as typed"
chk "%ff%fe" "$(q "select private.normalize_network_identifier('%FF%FE')")" "invalid UTF-8 kept as typed"
chk "a%2fb" "$(q "select private.normalize_network_identifier('a%2Fb')")" "decoded path separator is NOT introduced"
chk "a%20b" "$(q "select private.normalize_network_identifier('a%20b')")" "decoded whitespace is NOT introduced"
chk "a%00b" "$(q "select private.normalize_network_identifier('a%00b')")" "decoded control character is NOT introduced"
chk "durov" "$(q "select private.normalize_network_identifier('https://t.me/Durov')")" "ASCII behaviour identical to Phase 02"
chk "x" "$(q "select private.normalize_network_identifier('https://twitter.com/@X?s=1#a')")" "query/fragment/@ handling identical to Phase 02"

# duplicate protection: another user links the same channel by literal Unicode -> must now be refused
OUT=$($PSQL -X -At -c "set role authenticated; set request.jwt.claims to '{\"sub\":\"00000000-0000-0000-0000-0000000009a3\",\"role\":\"authenticated\"}'; select public.submit_network_account((select id from public.networks where slug='youtube'), '한글', null, true, true)" 2>&1)
case "$OUT" in *network_account_already_linked*|*already*) chk ok ok "after: literal Unicode username of an already linked channel is refused ($OUT)";; *) chk refused "$OUT" "after: duplicate refused";; esac
# same user's username and link must agree
OUT2=$($PSQL -X -At -c "set role authenticated; set request.jwt.claims to '{\"sub\":\"00000000-0000-0000-0000-0000000009a3\",\"role\":\"authenticated\"}'; select public.submit_network_account((select id from public.networks where slug='youtube'), '다른', 'https://www.youtube.com/@%ED%95%9C%EA%B8%80', true, true)" 2>&1)
case "$OUT2" in *mismatch*) chk ok ok "after: username and link of different channels are refused";; *) chk mismatch "$OUT2" "after: mismatch refused";; esac
OUT3=$($PSQL -X -At -c "set role authenticated; set request.jwt.claims to '{\"sub\":\"00000000-0000-0000-0000-0000000009a3\",\"role\":\"authenticated\"}'; select public.submit_network_account((select id from public.networks where slug='youtube'), '한글', 'https://www.youtube.com/@%ED%95%9C%EA%B8%80', true, true)" 2>&1)
case "$OUT3" in *already*) chk ok ok "after: Unicode username + encoded link of the SAME channel agree (then refused as duplicate)";; *) chk dup "$OUT3" "after: same-channel pair recognised";; esac

# --- rollback of the proposal ---
$PSQL -X -q -v ON_ERROR_STOP=1 -f "$DIR/20261117130000_PROPOSED_canonical_percent_decoding.rollback.sql" || { echo "FAIL  rollback failed"; FAIL=1; }
chk "%ed%95%9c%ea%b8%80" "$(q "select normalized_identifier from public.user_network_accounts where user_id='00000000-0000-0000-0000-0000000009a1'")" "rollback: old identifier restored"
chk "0" "$(q "select count(*) from pg_proc where proname='p05_pct_decode'")" "rollback: helper removed"
chk "%e%d" "$(q "select private.normalize_network_identifier('%E%D')")" "rollback: Phase 02 behaviour back"
chk "i" "$(q "select provolatile from pg_proc where proname='normalize_network_identifier'")" "rollback: function is IMMUTABLE again"

# --- cleanup of this script's own rows (superuser; the guard trigger and append-only history are bypassed only here) ---
$PSQL -X -q <<'SQL'
alter table public.network_account_events disable trigger nae2_append_only;
delete from public.network_account_events where user_id in ('00000000-0000-0000-0000-0000000009a1','00000000-0000-0000-0000-0000000009a2','00000000-0000-0000-0000-0000000009a3');
alter table public.network_account_events enable trigger nae2_append_only;
delete from public.user_network_accounts where user_id in ('00000000-0000-0000-0000-0000000009a1','00000000-0000-0000-0000-0000000009a2','00000000-0000-0000-0000-0000000009a3');
SQL
[ $FAIL -eq 0 ] && echo "RESULT: PASS" || echo "RESULT: FAIL"
exit $FAIL
