// DB parity: runs the REAL database functions in a scratch PostgreSQL and compares them with the TypeScript rules.
// Optional: set PHASE05_PSQL to a psql command line for a THROW-AWAY database that already has all migrations
// (e.g. PHASE05_PSQL="psql -h /tmp/sock -p 54329 -U postgres -d altask"). Without it the test is SKIPPED.
import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { normalizeIdentifier } from "../../src/lib/networks/core/validation.ts";
import { NETWORKS } from "../../src/lib/networks/core/catalog.ts";
import { ALLOWED_TRANSITIONS, STATUSES } from "../../src/lib/networks/core/status.ts";

const PSQL = process.env.PHASE05_PSQL;
const skip = PSQL ? false : "PHASE05_PSQL not set (needs a scratch database with the migrations applied)";
const q = (sql) => execSync(`${PSQL} -X -At -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).replace(/\r/g, "").trim();

test("parity: normalizeIdentifier equals private.normalize_network_identifier on every network's example link and username", { skip }, () => {
  const samples = NETWORKS.flatMap((n) => [n.usernamePlaceholder, "@" + n.usernamePlaceholder, n.urlPlaceholder, n.urlPlaceholder + "/", n.urlPlaceholder.toUpperCase() + "?x=1#y", " " + n.usernamePlaceholder + " "]).concat(["", "https://", "@@x", "a/b/c"]);
  for (const s of samples) {
    const db = q(`select coalesce(private.normalize_network_identifier('${s.replace(/'/g, "''")}'), '<null>')`);
    assert.equal(normalizeIdentifier(s) ?? "<null>", db, JSON.stringify(s));
  }
});
const PROBE = `
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000005f1', 'parity@example.test');
create function pg_temp.evidence(p_acc uuid) returns void language sql as $f$
  insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public,
      public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.id = p_acc;
$f$;
create function pg_temp.mv(p_from text, p_to text) returns text language plpgsql as $f$
declare v_acc uuid; v_net uuid := gen_random_uuid();
begin
  insert into public.networks (id, name, slug, sort_order, min_public_posts) values (v_net, 'Parity ' || p_from || p_to, 'parity-' || replace(p_from || '-' || p_to, '_', '-'), 970, 0);
  insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, declared_profile_photo, declared_profile_public)
    values ('00000000-0000-0000-0000-0000000005f1', v_net, 'p_' || p_from || p_to, 'p_' || p_from || p_to, true, true) returning id into v_acc;
  if p_from <> 'pending' then
    if p_from = 'verified' then perform pg_temp.evidence(v_acc); end if;
    update public.user_network_accounts set status = p_from::public.network_account_status,
      verified_at = case when p_from = 'verified' then now() end, unlinked_at = case when p_from = 'unlinked' then now() end where id = v_acc;
  end if;
  if p_to = 'verified' and p_from in ('pending', 'manual_review') then perform pg_temp.evidence(v_acc); end if;
  begin
    update public.user_network_accounts set status = p_to::public.network_account_status,
      verified_at = case when p_to = 'verified' then now() end, unlinked_at = case when p_to = 'unlinked' then now() end where id = v_acc;
    return 'ok';
  exception when others then return 'denied';
  end;
exception when others then return 'setup-error: ' || sqlerrm;
end $f$;
`;
test("parity: the guard trigger allows exactly the transitions of ALLOWED_TRANSITIONS (evidence supplied where 'verified' needs it)", { skip }, () => {
  const pairs = STATUSES.flatMap((from) => STATUSES.filter((to) => to !== from).map((to) => [from, to]));
  const sql = PROBE + pairs.map(([f, t]) => `select '${f}>${t}=' || pg_temp.mv('${f}','${t}');`).join("\n") + "\nrollback;\n";
  const out = execSync(`${PSQL} -X -At`, { input: sql, encoding: "utf8" }).replace(/\r/g, "");
  const got = Object.fromEntries(out.split("\n").filter((l) => l.includes(">")).map((l) => l.split("=")));
  assert.equal(Object.keys(got).length, 20);
  for (const [f, t] of pairs) assert.equal(got[`${f}>${t}`], ALLOWED_TRANSITIONS[f].includes(t) ? "ok" : "denied", `${f} -> ${t}`);
});

// Real PostgreSQL privilege check (plain SQL, no pgTAP, no shim): supabase/tests/manual/phase05-privileges.sql.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
test("privileges: phase05-privileges.sql passes on the scratch database (has_column_privilege / has_table_privilege / real role)", { skip }, () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "supabase", "tests", "manual", "phase05-privileges.sql");
  const out = execSync(`${PSQL} -X -At -v ON_ERROR_STOP=1 -f ${JSON.stringify(file)}`, { encoding: "utf8" }).replace(/\r/g, "");
  assert.ok((out.match(/\|PASS\|/g) ?? []).length >= 24, out);
  assert.ok(!/\|FAIL\|/.test(out), out);
});