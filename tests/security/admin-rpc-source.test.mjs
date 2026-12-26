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
