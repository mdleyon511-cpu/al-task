import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

const ADMIN_SQL_SOURCES = [
  "supabase/migrations/20261105120800_business_functions.sql",
  "supabase/migrations/20261215120000_phase09_guides_rules.sql",
  "supabase/migrations/20261221105853_phase13_admin_analytics.sql",
  "supabase/migrations/20261221130743_phase14_1_website_settings.sql",
  "supabase/migrations/20261221135437_phase14_2_rules_governance.sql",
  "supabase/migrations/20261221154334_phase14_3_service_network_governance.sql",
  "supabase/migrations/20261221161028_phase14_4_admin_security_governance.sql",
  "supabase/migrations/20261222150328_phase14_5_admin_session_review.sql",
  "supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql",
];

const ADMIN_GUARD = /private\.(?:require_admin_permission|has_admin_permission|has_any_admin_permission|is_admin|is_super_admin)\s*\(/i;

function parseFunctions(sql, file) {
  const functions = [];
  const matcher = /create\s+(?:or\s+replace\s+)?function\s+((?:public|private)\.[a-z_][a-z0-9_]*)\s*\(/ig;
  let match;

  while ((match = matcher.exec(sql)) !== null) {
    const start = match.index;
    const paramsEnd = matcher.lastIndex;
    const tail = sql.slice(paramsEnd);
    const delimiterMatch = tail.match(/\bas\s+(\$[a-z_][a-z0-9_]*\$|\$\$)/i);
    if (!delimiterMatch) continue;

    const delimiterOffset = tail.search(/\bas\s+(\$[a-z_][a-z0-9_]*\$|\$\$)/i);
    const bodyStart = paramsEnd + delimiterOffset + delimiterMatch[0].length;
    const delimiter = delimiterMatch[1];
    const bodyEnd = sql.indexOf(delimiter + ";", bodyStart);
    if (bodyEnd < 0) continue;

    const full = sql.slice(start, bodyEnd + delimiter.length + 1);
    functions.push({
      file,
      name: match[1],
      header: sql.slice(start, bodyStart),
      body: full.slice(bodyStart - start),
      full,
    });
  }

  return functions;
}

test("all source Admin RPCs use an explicit permission guard or a guarded SECURITY INVOKER delegate", () => {
  const functions = ADMIN_SQL_SOURCES.flatMap((file) => parseFunctions(read(file), file));
  const publicAdmin = functions.filter((fn) => fn.name.startsWith("public.admin_"));
  const privateImplementations = functions.filter((fn) => fn.name.startsWith("private."));
  assert.ok(publicAdmin.length >= 50, "expected the reviewed Admin RPC inventory, found " + publicAdmin.length);

  const failures = [];
  for (const fn of publicAdmin) {
    const header = fn.header;
    const hasPinnedSearchPath = /set\s+search_path\s*(?:=|to)\s*''/i.test(header);
    const directGuard = ADMIN_GUARD.test(fn.full);

    const delegatesToGuardedPrivateFunction = [...fn.full.matchAll(/private\.([a-z_][a-z0-9_]*)\s*\(/ig)]
      .some((call) => privateImplementations.some((impl) =>
        impl.name === "private." + call[1] && ADMIN_GUARD.test(impl.full)
      ));

    const securityDefiner = /\bsecurity\s+definer\b/i.test(header);
    const securityInvoker = /\bsecurity\s+invoker\b/i.test(header);
    const validAuthorization = directGuard || (!securityDefiner && delegatesToGuardedPrivateFunction);

    if (!hasPinnedSearchPath || (!securityDefiner && !securityInvoker) || !validAuthorization) {
      failures.push({
        file: fn.file,
        name: fn.name,
        hasPinnedSearchPath,
        securityDefiner,
        securityInvoker,
        directGuard,
        delegatesToGuardedPrivateFunction,
      });
    }
  }

  assert.deepEqual(failures, [], "Admin RPCs need a fixed search_path and a reviewed permission guard: " + JSON.stringify(failures));
});

test("A.3.6 keeps all Admin RPC execution closed and guards sensitive dashboard/analytics data", () => {
  const migration = read("supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql");
  const a36Test = read("supabase/tests/phase_a3_admin_rpc_authorization_test.sql");
  const analytics = read("supabase/migrations/20261221105853_phase13_admin_analytics.sql");
  const phase19 = read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");

  assert.match(migration, /to_regprocedure\('private\.get_admin_platform_analytics_internal\(date,date,text\)'\)/);
  assert.match(migration, /to_regprocedure\('public\.get_admin_platform_analytics\(date,date,text\)'\)/);
  assert.match(migration, /to_regprocedure\('public\.admin_dashboard_stats\(\)'\)/);
  assert.match(migration, /to_regprocedure\('public\.admin_review_pro_campaign_request\(uuid,boolean,text\)'\)/);
  assert.match(migration, /private\.require_admin_permission\(''analytics\.view''\)/);
  assert.match(migration, /private\.has_admin_permission\(''deposits\.view''\)/);
  assert.match(migration, /private\.has_admin_permission\(''withdrawals\.view''\)/);
  assert.match(migration, /private\.has_admin_permission\(''wallets\.view''\)/);
  assert.match(migration, /delete from public\.admin_role_permissions/i);
  assert.match(migration, /pro_campaigns\.review/);
  assert.match(migration, /revoke all on function/i);
  assert.doesNotMatch(migration, /\bgrant\s+execute\b/i, "A.3.6 must not restore any Admin RPC EXECUTE grant");

  assert.match(analytics, /private\.get_admin_platform_analytics_internal/);
  assert.match(phase19, /private\.apply_wallet_transaction\([\s\S]{0,300}?'campaign_charge'/i,
    "Pro campaign approval must remain classified as a wallet-charging operation");
  assert.match(a36Test, /has_function_privilege/);
  assert.match(a36Test, /pro_campaigns\.review/);
  assert.match(a36Test, /rollback;\s*$/i);
});


test("A.3.7.1 uses a minimal service-only profile status RPC, never direct service_role profile SELECT", () => {
  const migration = read("supabase/migrations/20261226155000_phase_a3_service_profile_status_rpc.sql");
  const server = read("src/lib/phase06/server.ts");
  const sqlTest = read("supabase/tests/phase_a3_service_profile_status_rpc_test.sql");
  const uploader = server.slice(
    server.indexOf("export function storageFor("),
    server.indexOf("export function verifyServiceClient("),
  );

  assert.match(migration, /create function public\.service_is_account_active\(p_user_id uuid\)/i);
  assert.match(migration, /auth\.role\(\)\) is distinct from 'service_role'/i);
  assert.match(migration, /returns boolean/i);
  assert.match(migration, /grant execute on function public\.service_is_account_active\(uuid\) to service_role/i);
  assert.doesNotMatch(migration, /\bgrant\s+(select|insert|update|delete|all)[^;]*public\.profiles\b/i,
    "A.3.7.1 must not grant direct profile-table access");

  assert.match(uploader, /service\.rpc\(\s*"service_is_account_active"/);
  assert.match(uploader, /accountIsActive !== true/);
  assert.doesNotMatch(uploader, /\.from\("profiles"\)/,
    "service-role upload path must not directly SELECT profile rows");

  assert.match(sqlTest, /active profile did not return true/);
  assert.match(sqlTest, /suspended profile did not return false/);
  assert.match(sqlTest, /non-service JWT passed/);
  assert.match(sqlTest, /rollback;\s*$/i);
});


test("A.3.7.2 uses service-only verification RPCs and preserves the database attempt state machine", () => {
  const migration = read("supabase/migrations/20261226156000_phase_a3_service_verification_rpcs.sql");
  const sqlTest = read("supabase/tests/phase_a3_service_verification_rpcs_test.sql");
  const server = read("src/lib/phase06/server.ts");
  const adapter = server.slice(server.indexOf("export function verifyServiceClient("));

  assert.match(migration, /navat_before_insert/);
  assert.match(migration, /private\.verification_attempt_before_insert\(\)/);
  assert.match(migration, /create function public\.service_get_verification_request\(p_request_id uuid\)/i);
  assert.match(migration, /create function public\.service_record_verification_attempt/i);
  assert.match(migration, /verification_screenshot_owner_mismatch/);
  assert.match(migration, /p\.account_status='active'[\s\S]{0,140}r\.status='pending'/,
    "request code-hash lookup must suppress inactive accounts");
  const attemptOwnerLookup = migration.slice(
    migration.indexOf("select r.user_id into v_owner_id"),
    migration.indexOf("if not found then", migration.indexOf("select r.user_id into v_owner_id")),
  );
  assert.doesNotMatch(attemptOwnerLookup, /p\.account_status='active'/,
    "attempt insertion must reach the authoritative trigger so it can reject suspended profiles");
  assert.match(migration, /auth\.role\(\)\) is distinct from 'service_role'/i);
  assert.match(migration, /grant execute on function public\.service_get_verification_request\(uuid\)\s+to service_role/i);
  assert.match(migration, /grant execute on function public\.service_record_verification_attempt/i);
  assert.doesNotMatch(migration, /\bgrant\s+(select|insert|update|delete|all)[^;]*public\.network_account_verification_(requests|attempts)\b/i,
    "A.3.7.2 must not grant direct verification table access");

  assert.match(adapter, /svc\.rpc\("service_get_verification_request"/);
  assert.match(adapter, /svc\.rpc\("service_record_verification_attempt"/);
  assert.doesNotMatch(adapter, /\.from\("network_account_verification_requests"\)/);
  assert.doesNotMatch(adapter, /\.from\("network_account_verification_attempts"\)/);

  assert.match(sqlTest, /trigger-derived identity\/number/);
  assert.match(sqlTest, /mismatched screenshot owner prefix was accepted/);
  assert.match(sqlTest, /attempts_used to 2/);
  assert.match(sqlTest, /suspended owner received a verification code hash/);
  assert.match(sqlTest, /suspended owner was allowed to create an attempt/);
  assert.match(sqlTest, /expected trigger account_not_active denial/);
  assert.match(sqlTest, /authenticated JWT passed the service-only request RPC/);
  assert.match(sqlTest, /rollback;\s*$/i);
});


test("A.3.7.3 exposes only owner/Admin network-event history and removes service_role actor-id access", () => {
  const migration = read("supabase/migrations/20261226157000_phase_a3_network_event_read_policy.sql");
  const sqlTest = read("supabase/tests/phase_a3_network_event_read_policy_test.sql");
  const data = read("src/lib/networks/core/data.ts");
  const eventSource = migration.slice(
    migration.indexOf("grant select ("),
    migration.indexOf("on table public.network_account_events to authenticated"),
  );

  assert.match(migration, /nae2_append_only/);
  assert.match(migration, /nae2_no_truncate/);
  assert.match(migration, /private\.prevent_mutation\(\)/);
  assert.match(eventSource, /id[\s\S]*user_network_account_id[\s\S]*user_id[\s\S]*action[\s\S]*previous_status[\s\S]*new_status[\s\S]*created_at/);
  assert.doesNotMatch(eventSource, /actor_id|actor_type|network_id|replaces_account_id/);
  assert.match(migration, /nae2_select_own_or_admin/);
  assert.match(migration, /private\.has_admin_permission\('verification\.view'\)/);
  assert.match(migration, /revoke all privileges on table public\.network_account_events[\s\S]{0,160}service_role/i);
  assert.doesNotMatch(migration, /grant select on public\.network_account_events to service_role/i);
  assert.match(migration, /p\.proname ~ '\^admin_'/);
  assert.match(migration, /revoke all on function %s from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(migration, /\bgrant\s+execute\b/i);

  assert.match(data, /EVENT_COLUMNS = "id,user_network_account_id,action,previous_status,new_status,created_at"/);
  assert.match(data, /\.from\("network_account_events"\)\.select\(EVENT_COLUMNS\)/);

  assert.match(sqlTest, /owner can read stranger event row/);
  assert.match(sqlTest, /stranger can read owner event/);
  assert.match(sqlTest, /verification Admin sees/);
  assert.match(sqlTest, /actor_id was directly selectable/);
  assert.match(sqlTest, /anon unexpectedly read account event history/);
  assert.match(sqlTest, /service_role unexpectedly read account event history/);
  assert.match(sqlTest, /owner directly inserted an event/);
  assert.match(sqlTest, /owner directly updated append-only event/);
  assert.match(sqlTest, /owner directly deleted append-only event/);
  assert.match(sqlTest, /owner truncated append-only event history/);
  assert.match(sqlTest, /rollback;\s*$/i);
});


test("A.3.7.3 narrows append-only network event history to owner/Admin safe columns", () => {
  const migration = read("supabase/migrations/20261226157000_phase_a3_network_event_read_policy.sql");
  const sqlTest = read("supabase/tests/phase_a3_network_event_read_policy_test.sql");
  const data = read("src/lib/networks/core/data.ts");
  const phase05 = read("supabase/migrations/20261117120000_phase05_network_account_management.sql");

  assert.match(migration, /nae2_append_only/);
  assert.match(migration, /nae2_no_truncate/);
  assert.match(migration, /private\.prevent_mutation\(\)/);
  assert.match(migration, /nae2_select_own_or_admin/);
  assert.match(migration, /private\.has_admin_permission\('verification\.view'\)/);
  assert.match(migration, /p\.proname ~ '\^admin_'/);
  assert.match(migration, /revoke all on function %s from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(migration, /\bgrant\s+execute\b/i);
  assert.doesNotMatch(migration, /grant select on public\.network_account_events to service_role/i);

  const grantStart = migration.indexOf("grant select (");
  const grantEnd = migration.indexOf(") on table public.network_account_events to authenticated", grantStart);
  assert.ok(grantStart >= 0 && grantEnd > grantStart, "safe event column grant exists");
  const grantColumns = migration.slice(grantStart,grantEnd);
  assert.match(grantColumns,/user_id/);
  assert.match(grantColumns,/action/);
  assert.match(grantColumns,/created_at/);
  assert.doesNotMatch(grantColumns,/actor_id|actor_type|network_id|replaces_account_id/);

  assert.match(phase05,/grant select on public\.network_account_events to service_role/i,
    "A.3.7.3 removes the original Phase05 broad service_role table grant");
  assert.match(data,/EVENT_COLUMNS = "id,user_network_account_id,action,previous_status,new_status,created_at"/);
  assert.match(data,/\.from\("network_account_events"\)\.select\(EVENT_COLUMNS\)/);

  for (const assertion of [
    /owner can read stranger event row/,
    /stranger can read owner event/,
    /verification Admin sees/,
    /actor_id was directly selectable/,
    /anon unexpectedly read account event history/,
    /service_role unexpectedly read account event history/,
    /owner directly inserted an event/,
    /owner directly updated append-only event/,
    /owner directly deleted append-only event/,
    /owner truncated append-only event history/,
    /rollback;\s*$/i,
  ]) assert.match(sqlTest,assertion);
});


test("A.3 indexes the Admin assigner foreign key without widening access", () => {
  const migration = read("supabase/migrations/20261227035229_phase_a3_admin_assigner_fk_index.sql");
  const sqlTest = read("supabase/tests/phase_a3_admin_assigner_fk_index_test.sql");

  assert.match(migration, /admin_user_roles_assigned_by_fkey/);
  assert.match(migration, /confdeltype='n'/);
  assert.match(migration, /create index if not exists admin_user_roles_assigned_by_idx/i);
  assert.match(migration, /on public\.admin_user_roles\s*\(assigned_by\)/i);
  assert.match(migration, /indisvalid and i\.indisready/i);
  assert.doesNotMatch(migration, /\bgrant\b|\bcreate policy\b|\balter table\b/i,
    "the performance fix must not change grants, RLS, or schema ownership");

  assert.match(sqlTest, /admin_user_roles_assigned_by_idx/);
  assert.match(sqlTest, /admin_user_roles_assigned_by_fkey/);
  assert.match(sqlTest, /rollback;\s*$/i);
});
