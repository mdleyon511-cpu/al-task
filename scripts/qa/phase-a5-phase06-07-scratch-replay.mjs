import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractSqlFunction,
  validateScratchDatabaseUrl,
} from './phase-a4-nonfinancial-scratch-replay.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DATABASE_NAME = 'al_task_a4_scratch';
const SERVER_VERSION = '170012';

export const A5_EXCLUSIONS = Object.freeze([
  'supabase/migrations/20261105120500_wallet_payments.sql',
  'the complete supabase/migrations/20261105120800_business_functions.sql',
  'supabase/migrations/20261124120100_phase06_canonical_identifier.sql',
  'supabase/migrations/20261124120200_phase06_storage.sql (contains deposit-proofs)',
  'supabase/migrations/20261201120200_phase07_support_storage.sql (duplicate Storage policies)',
  'supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql',
  'supabase/migrations/20261226143850_phase_a3_privilege_hardening.sql (A4 scratch baseline is used)',
  'supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql (Phase13/19.2 dependency)',
  'supabase/seed.sql',
  'Phase16 cron/background-job activation',
  'all wallet, payment, deposit, withdrawal, campaign-charge and reward-credit operations',
]);

const SOURCE = Object.freeze({
  campaigns: 'supabase/migrations/20261105120600_campaigns_tasks.sql',
  supportBase: 'supabase/migrations/20261105120700_support_content_audit.sql',
  businessFunctions: 'supabase/migrations/20261105120800_business_functions.sql',
  basePolicies: 'supabase/migrations/20261105120900_rls_policies_grants.sql',
  phase06: 'supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql',
  phase07Enum: 'supabase/migrations/20261201120000_phase07_support_status_enum.sql',
  phase07: 'supabase/migrations/20261201120100_phase07_support_helpdesk.sql',
  phase06Rollback: 'supabase/rollback/20261124120000_phase06_rollback.sql',
  phase07Rollback: 'supabase/rollback/20261201120000_phase07_rollback.sql',
});

const CAMPAIGN_COLUMNS = [
  'id', 'campaign_code', 'advertiser_id', 'service_id', 'instruction_template_id',
  'instructions_version', 'campaign_type', 'review_mode', 'target_url',
  'quantity_total', 'submitted_count', 'budget_total', 'advertiser_price_snapshot',
  'instructions_snapshot', 'status', 'created_at', 'launched_at',
  'completed_at', 'cancelled_at', 'removed_at', 'updated_at',
].join(',\n  ');

const SUBMISSION_COLUMNS = [
  'id', 'campaign_id', 'worker_id', 'reservation_id', 'proof_screenshot_path',
  'proof_note', 'status', 'reward_amount', 'rejection_reason', 'submitted_at',
  'reviewed_at', 'created_at', 'updated_at',
].join(',\n  ');

const SAFE_CAMPAIGN_SELECT = [
  'revoke select on table public.campaigns from authenticated;',
  'revoke select (charge_transaction_id, unspent_amount_at_close, worker_reward_snapshot, platform_commission_snapshot)',
  '  on public.campaigns from authenticated;',
  'grant select (' + CAMPAIGN_COLUMNS + ') on public.campaigns to authenticated;',
].join('\n');

const SAFE_BASE_TASK_GRANTS = [
  'grant select (' + CAMPAIGN_COLUMNS + ') on public.campaigns to authenticated;',
  'grant select on public.campaign_targeting, public.task_reservations, public.task_reviews to authenticated;',
  'grant select (' + SUBMISSION_COLUMNS + ') on public.task_submissions to authenticated;',
  'grant select on public.pro_campaign_details, public.task_issue_reports to authenticated;',
  'grant update (category, title, description, proof_requirements, review_guidelines)',
  '  on public.pro_campaign_details to authenticated;',
  'grant update (review_status, reviewed_by, reviewed_at) on public.task_issue_reports to authenticated;',
].join('\n');

function readRepoFile(path) {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function replaceExactly(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error('A5 expected exactly one occurrence for ' + label + '; found ' + count + '.');
  }
  return source.replace(before, after);
}

function extractBetween(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  const end = start < 0 ? -1 : source.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error('A5 could not locate the exact source section: ' + label + '.');
  }
  return source.slice(start, end);
}

export function statementFrom(source, prefix, label) {
  const start = source.indexOf(prefix);
  if (start < 0) throw new Error('A5 source statement is missing: ' + label + '.');
  const end = source.indexOf(';', start);
  if (end < 0) throw new Error('A5 source statement has no terminator: ' + label + '.');
  return source.slice(start, end + 1);
}

function removeFunctionAndAcl(source, qualifiedName) {
  const escaped = qualifiedName.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, '\\$&');
  const header = new RegExp('create\\s+(?:or\\s+replace\\s+)?function\\s+' + escaped + '\\s*\\(', 'i');
  const match = header.exec(source);
  if (!match) throw new Error('A5 required finance-coupled function was not found: ' + qualifiedName + '.');
  const definition = extractSqlFunction(source, qualifiedName);
  source = source.slice(0, match.index) + source.slice(match.index + definition.length);

  const statementPatterns = [
    new RegExp('^\\s*revoke\\s+all\\s+on\\s+function\\s+' + escaped + '\\s*\\([^;]*?;\\s*', 'im'),
    new RegExp('^\\s*grant\\s+execute\\s+on\\s+function\\s+' + escaped + '\\s*\\([^;]*?;\\s*', 'im'),
    new RegExp('^\\s*comment\\s+on\\s+function\\s+' + escaped + '\\s*\\([^;]*?;\\s*', 'im'),
  ];
  for (const pattern of statementPatterns) source = source.replace(pattern, '\n');
  if (header.test(source)) {
    throw new Error('A5 did not remove the excluded function: ' + qualifiedName + '.');
  }
  return source;
}

export function buildFinanceExcludedCampaignSchema(sql) {
  if (typeof sql !== 'string') throw new TypeError('Phase02 campaign SQL must be a string.');
  sql = replaceExactly(
    sql,
    'charge_transaction_id         uuid not null references public.wallet_transactions (id) on delete restrict,',
    'charge_transaction_id         uuid,',
    'nullable opaque campaign charge reference',
  );
  sql = replaceExactly(
    sql,
    'reward_transaction_id  uuid references public.wallet_transactions (id) on delete restrict,',
    'reward_transaction_id  uuid,',
    'nullable opaque reward credit reference',
  );
  if (/references\s+public\.wallet_transactions/i.test(sql)) {
    throw new Error('A5 campaign schema still has a wallet-ledger foreign key.');
  }
  return sql;
}

export function buildFinanceExcludedCampaignPolicyBlock(sql) {
  if (typeof sql !== 'string') throw new TypeError('Base policy SQL must be a string.');
  const block = extractBetween(sql, '-- 7. Campaigns & tasks', '-- 8. Support', 'Phase02 campaigns/tasks RLS block');
  const originalGrant = [
    'grant select on public.campaigns, public.campaign_targeting, public.task_reservations,',
    '                public.task_submissions, public.task_reviews to authenticated;',
    'grant select on public.pro_campaign_details, public.task_issue_reports to authenticated;',
    'grant update (category, title, description, proof_requirements, review_guidelines)',
    '  on public.pro_campaign_details to authenticated;',
    'grant update (review_status, reviewed_by, reviewed_at) on public.task_issue_reports to authenticated;',
  ].join('\n');
  const transformed = replaceExactly(block, originalGrant, SAFE_BASE_TASK_GRANTS, 'safe Phase02 task/campaign column grants');
  if (!/create policy campaigns_select_own/i.test(transformed)
      || !/create policy tr_select_own/i.test(transformed)
      || !/create policy ts_select_own/i.test(transformed)
      || !/create policy tir_update_admin/i.test(transformed)) {
    throw new Error('A5 campaign/task RLS policy block is incomplete.');
  }
  if (/grant select on public\.task_submissions\s+to authenticated/i.test(transformed)) {
    throw new Error('A5 task_submissions table grant would expose reward_transaction_id.');
  }
  return transformed;
}

export function buildSafePhase02BusinessFunctions(sql) {
  if (typeof sql !== 'string') throw new TypeError('Business-function source must be a string.');
  const safeNames = [
    'private.close_campaign',
    'public.get_available_tasks',
    'public.reserve_task',
    'public.submit_task',
    'public.report_task_issue',
    'public.get_my_tasks',
  ];
  const extracted = safeNames.map((name) => extractSqlFunction(sql, name));
  const grants = [
    'revoke all on function public.get_available_tasks(integer, integer) from public, anon, authenticated, service_role;',
    'grant execute on function public.get_available_tasks(integer, integer) to authenticated;',
    'revoke all on function public.reserve_task(uuid) from public, anon, authenticated, service_role;',
    'grant execute on function public.reserve_task(uuid) to authenticated;',
    'revoke all on function public.submit_task(uuid, text, text) from public, anon, authenticated, service_role;',
    'grant execute on function public.submit_task(uuid, text, text) to authenticated;',
    'revoke all on function public.report_task_issue(uuid, public.task_issue_category, text) from public, anon, authenticated, service_role;',
    'grant execute on function public.report_task_issue(uuid, public.task_issue_category, text) to authenticated;',
    'revoke all on function public.get_my_tasks() from public, anon, authenticated, service_role;',
    'grant execute on function public.get_my_tasks() to authenticated;',
  ].join('\n');
  const result = extracted.join('\n\n') + '\n\n' + grants + '\n';
  if (/launch_campaign|apply_wallet_transaction|create_deposit_request|request_withdrawal|admin_review_submission|complete_automatic_review/i.test(result)) {
    throw new Error('A5 safe Phase02 function extract accidentally contains a finance/payout path.');
  }
  return result;
}

export function buildFinanceExcludedPhase06(sql) {
  if (typeof sql !== 'string') throw new TypeError('Phase06 SQL must be a string.');
  const originalCampaignGrant = [
    'revoke select on table public.campaigns from authenticated;',
    'grant select (id, campaign_code, advertiser_id, service_id, instruction_template_id, instructions_version, campaign_type,',
    '              review_mode, target_url, quantity_total, submitted_count, budget_total, advertiser_price_snapshot,',
    '              instructions_snapshot, status, charge_transaction_id, unspent_amount_at_close, created_at, launched_at,',
    '              completed_at, cancelled_at, removed_at, updated_at)',
    '  on public.campaigns to authenticated;',
  ].join('\n');
  sql = replaceExactly(sql, originalCampaignGrant, SAFE_CAMPAIGN_SELECT, 'Phase06 campaign safe read-column allow-list');

  sql = replaceExactly(
    sql,
    'grant select on public.network_account_screenshots to authenticated, service_role;',
    'grant select on public.network_account_screenshots to authenticated;',
    'Phase06 screenshot table service-role grant',
  );
  sql = replaceExactly(
    sql,
    'grant select on public.campaign_events to authenticated, service_role;',
    'grant select on public.campaign_events to authenticated;',
    'Phase06 event table service-role grant',
  );
  sql = replaceExactly(
    sql,
    'grant select on public.pro_campaign_requests to authenticated, service_role;',
    'grant select on public.pro_campaign_requests to authenticated;',
    'Phase06 Pro request service-role grant',
  );
  sql = replaceExactly(
    sql,
    'grant select on public.network_account_screenshots, public.campaign_events, public.pro_campaign_requests to service_role;',
    '-- A5: no direct service_role table grants; reviewed server RPCs remain the only access path.',
    'Phase06 aggregate service-role table grant',
  );

  for (const name of [
    'public.get_my_campaign_stats',
    'public.admin_get_campaign',
    'public.admin_review_queue_submission',
    'public.admin_review_pro_campaign_request',
    'public.admin_dashboard_stats',
  ]) {
    sql = removeFunctionAndAcl(sql, name);
  }

  if (/private\.apply_wallet_transaction\s*\(/i.test(sql)
      || /grant select on public\.(network_account_screenshots|campaign_events|pro_campaign_requests)[^;]*to authenticated,\s*service_role/i.test(sql)
      || /grant select on public\.(network_account_screenshots|campaign_events|pro_campaign_requests)[^;]*to service_role/i.test(sql)) {
    throw new Error('A5 Phase06 transform retained a financial RPC or direct service-role table grant.');
  }
  return sql;
}

export function buildFinanceExcludedPhase07(sql) {
  if (typeof sql !== 'string') throw new TypeError('Phase07 SQL must be a string.');
  sql = replaceExactly(
    sql,
    'grant select on public.support_internal_notes, public.support_attachments, public.support_ticket_events to service_role;',
    '-- A5: no direct service_role table grants; SECURITY DEFINER ticket RPCs own this access path.',
    'Phase07 support service-role table grant',
  );
  if (/grant\s+select\s+on\s+public\.support_(internal_notes|attachments|ticket_events)[^;]*to\s+service_role/i.test(sql)) {
    throw new Error('A5 Phase07 transform retained direct service_role access to support tables.');
  }
  return sql;
}

export function buildFailClosedPhase07Rollback(sql) {
  if (typeof sql !== 'string') throw new TypeError('Phase07 rollback source must be a string.');
  sql = replaceExactly(
    sql,
    '-- Never run against Production without a verified backup. Returns the Phase 02 support behaviour.',
    '-- Never run against Production without a verified backup. The Phase02 support tables remain RLS-enabled and direct API access stays revoked; Phase07 RPCs are not restored by this rollback.',
    'Phase07 rollback boundary comment',
  );
  const startMarker = '-- 6. Phase 02 grants and policies (verbatim from 20261105120900)';
  const endMarker = '-- -----------------------------------------------------------------------------\n-- 9. Notifications, announcements, guides, rules, settings, achievements';
  const oldBlock = extractBetween(sql, startMarker, endMarker, 'Phase07 rollback legacy direct-grant section');
  const replacement = [
    '-- 6. A3-compatible fail-closed support boundary.',
    '-- Do not restore legacy browser INSERT/UPDATE access during rollback.',
    'alter table public.support_tickets enable row level security;',
    'alter table public.support_messages enable row level security;',
    'revoke all on table public.support_tickets, public.support_messages from public, anon, authenticated, service_role;',
    'drop policy if exists st_select_own on public.support_tickets;',
    'drop policy if exists st_select_admin on public.support_tickets;',
    'drop policy if exists st_insert_own on public.support_tickets;',
    'drop policy if exists st_close_own on public.support_tickets;',
    'drop policy if exists st_update_admin on public.support_tickets;',
    'drop policy if exists sm_select_own on public.support_messages;',
    'drop policy if exists sm_select_admin on public.support_messages;',
    'drop policy if exists sm_insert_user on public.support_messages;',
    'drop policy if exists sm_insert_admin on public.support_messages;',
    '',
  ].join('\n');
  sql = sql.replace(oldBlock, replacement);
  if (/grant\s+(?:select|insert|update)\s+on\s+public\.support_(tickets|messages)\s+to\s+authenticated/i.test(sql)
      || /create policy (?:st_|sm_)(?:select|insert|close|update)/i.test(sql)) {
    throw new Error('A5 Phase07 rollback still restores direct browser support-table access.');
  }
  return sql;
}

export function buildSafePhase06Rollback(sql) {
  if (typeof sql !== 'string') throw new TypeError('Phase06 rollback source must be a string.');
  return replaceExactly(
    sql,
    'grant select on table public.campaigns to authenticated;',
    [
      'revoke select on table public.campaigns from public, anon, authenticated, service_role;',
      'revoke select (charge_transaction_id, unspent_amount_at_close, worker_reward_snapshot, platform_commission_snapshot)',
      '  on public.campaigns from authenticated;',
      'grant select (' + CAMPAIGN_COLUMNS + ') on public.campaigns to authenticated;',
    ].join('\n'),
    'Phase06 rollback safe campaign-column grant',
  );
}

function psqlArgs(databaseUrl) {
  return [
    '-X',
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    '--quiet',
    '--tuples-only',
    '--no-align',
    '--dbname',
    databaseUrl.href,
  ];
}

function runPsql(databaseUrl, sql, label) {
  const result = spawnSync('psql', psqlArgs(databaseUrl), {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 24 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw new Error('A5 ' + label + ' could not start psql: ' + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || 'psql exited unsuccessfully').trim();
    throw new Error('A5 ' + label + ' failed (exit ' + result.status + '):\n' + detail.slice(-12000));
  }
  return (result.stdout || '').trim();
}

function ensureNoHostedCredentials() {
  const forbidden = [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ACCESS_TOKEN',
    'NEXT_PUBLIC_SUPABASE_URL',
  ];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) {
    throw new Error('A5 refuses hosted Supabase credentials/environment values: ' + present.join(', '));
  }
}

function enableRlsOnEveryPublicTableSql() {
  return [
    'do $a5_rls$',
    'declare v_table record;',
    'begin',
    '  for v_table in',
    '    select n.nspname, c.relname from pg_class c',
    '    join pg_namespace n on n.oid = c.relnamespace',
    "    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity",
    '  loop',
    "    execute format('alter table %I.%I enable row level security', v_table.nspname, v_table.relname);",
    '  end loop;',
    '  alter table public.support_tickets enable row level security;',
    '  alter table public.support_messages enable row level security;',
    '  revoke all on table public.support_tickets, public.support_messages',
    '    from public, anon, authenticated, service_role;',
    'end;',
    '$a5_rls$;',
  ].join('\n');
}

function executeReplay() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  const identity = runPsql(
    databaseUrl,
    "select current_database() || '|' || current_setting('server_version_num');",
    'target preflight',
  );
  if (identity !== DATABASE_NAME + '|' + SERVER_VERSION) {
    throw new Error('A5 refuses unexpected scratch target/version. Received: ' + identity);
  }

  const campaignSource = readRepoFile(SOURCE.campaigns);
  const supportBaseSource = readRepoFile(SOURCE.supportBase);
  const businessSource = readRepoFile(SOURCE.businessFunctions);
  const basePolicySource = readRepoFile(SOURCE.basePolicies);
  const phase06Source = readRepoFile(SOURCE.phase06);
  const phase07EnumSource = readRepoFile(SOURCE.phase07Enum);
  const phase07Source = readRepoFile(SOURCE.phase07);
  const phase06RollbackSource = readRepoFile(SOURCE.phase06Rollback);
  const phase07RollbackSource = readRepoFile(SOURCE.phase07Rollback);

  const plans = [
    {
      path: SOURCE.campaigns,
      source: campaignSource,
      sql: buildFinanceExcludedCampaignSchema(campaignSource),
      note: 'Only the two wallet-ledger foreign keys were removed; their UUID columns remain nullable opaque references.',
    },
    {
      path: SOURCE.supportBase,
      source: supportBaseSource,
      sql: supportBaseSource,
      note: 'Base support, notifications and shared content tables/triggers; only synthetic built-in achievement catalogue rows are inserted by this migration.',
    },
    {
      path: SOURCE.basePolicies + ' :: campaigns/tasks section only',
      source: basePolicySource,
      sql: buildFinanceExcludedCampaignPolicyBlock(basePolicySource)
        + '\n\n' + BASE_SUPPORT_SELECT_POLICIES,
      note: 'Only the Phase02 campaigns/tasks policy block and owner/Admin support SELECT predicates were replayed; direct support table grants and all finance grants/policies were excluded.',
    },
    {
      path: SOURCE.businessFunctions + ' :: exact non-financial function extracts',
      source: businessSource,
      sql: buildSafePhase02BusinessFunctions(businessSource),
      note: 'Only close_campaign, task discovery, reservation, proof submission, task issue reporting and My Tasks functions were extracted. Campaign launch, approval/payout, deposit, withdrawal, wallet and role-mutation functions were not imported.',
    },
    {
      path: SOURCE.phase06,
      source: phase06Source,
      sql: buildFinanceExcludedPhase06(phase06Source),
      note: 'Wallet-charge/reward-credit/Admin dashboard money functions were removed; campaign sensitive columns are narrowed and service_role direct table grants are removed.',
    },
    {
      path: SOURCE.phase07Enum,
      source: phase07EnumSource,
      sql: phase07EnumSource,
      separateInvocation: true,
      note: 'Additive support enum values are committed separately before the helpdesk function migration uses them.',
    },
    {
      path: SOURCE.phase07,
      source: phase07Source,
      sql: buildFinanceExcludedPhase07(phase07Source),
      note: 'Support ticket RPC/authorization source retained; direct service_role SELECT on support metadata tables is removed. Phase07 storage migration is deliberately skipped because A3 already provisions the private support bucket/read boundary.',
    },
  ];

  const applied = [];
  for (const item of plans) {
    runPsql(databaseUrl, item.sql, item.path);
    applied.push({
      path: item.path,
      sourceSha256: sha256(item.source),
      appliedSqlSha256: sha256(item.sql),
      status: 'passed',
      note: item.note,
    });
  }

  const rlsSql = enableRlsOnEveryPublicTableSql();
  runPsql(databaseUrl, rlsSql, 'enable RLS on all newly-added public tables and close support direct grants');
  applied.push({
    path: 'A5 scratch-only dynamic RLS/default-deny boundary',
    appliedSqlSha256: sha256(rlsSql),
    status: 'passed',
  });

  const testPath = 'supabase/tests/phase_a5_phase06_07_scratch_test.sql';
  runPsql(databaseUrl, readRepoFile(testPath), testPath);
  const preRollbackPath = 'tests/fixtures/phase-a5/post-replay-invariants.sql';
  runPsql(databaseUrl, readRepoFile(preRollbackPath), preRollbackPath);

  const phase07Rollback = buildFailClosedPhase07Rollback(phase07RollbackSource);
  runPsql(databaseUrl, phase07Rollback, SOURCE.phase07Rollback + ' :: A3-compatible fail-closed adaptation');
  applied.push({
    path: SOURCE.phase07Rollback + ' :: A3-compatible fail-closed adaptation',
    sourceSha256: sha256(phase07RollbackSource),
    appliedSqlSha256: sha256(phase07Rollback),
    status: 'passed',
    note: 'Rollback removes Phase07 feature schema while keeping support_tickets/messages RLS-enabled and all direct API table grants/policies closed.',
  });

  const phase06Rollback = buildSafePhase06Rollback(phase06RollbackSource);
  runPsql(databaseUrl, phase06Rollback, SOURCE.phase06Rollback + ' :: safe campaign-column rollback adaptation');
  applied.push({
    path: SOURCE.phase06Rollback + ' :: safe campaign-column rollback adaptation',
    sourceSha256: sha256(phase06RollbackSource),
    appliedSqlSha256: sha256(phase06Rollback),
    status: 'passed',
    note: 'Rollback removes Phase06 add-on tables/functions but restores only the safe campaign column allow-list; charge/reward/unspent columns remain unreadable.',
  });

  const postRollbackPath = 'tests/fixtures/phase-a5/post-rollback-invariants.sql';
  runPsql(databaseUrl, readRepoFile(postRollbackPath), postRollbackPath);

  const report = {
    suite: 'AL Task A.5 finance-excluded Phase06/07 PostgreSQL scratch integration and rollback replay',
    database: DATABASE_NAME,
    postgresServerVersion: '17.12',
    migrationsAndAdaptations: applied,
    testSuites: [
      { path: testPath, status: 'passed', note: 'Synthetic worker/advertiser/support-admin identities, task reservation/submission, support ticket lifecycle and authorization all rolled back.' },
      { path: preRollbackPath, status: 'passed' },
      { path: SOURCE.phase07Rollback + ' :: A3-compatible fail-closed adaptation', status: 'passed' },
      { path: SOURCE.phase06Rollback + ' :: safe campaign-column rollback adaptation', status: 'passed' },
      { path: postRollbackPath, status: 'passed' },
    ],
    financialExclusions: [...A5_EXCLUSIONS],
    financeExcluded: true,
    seedSqlExecuted: false,
    smtpOrCronActivated: false,
    physicalStorageObjectsUploaded: false,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    walletPaymentOrRealMoneyOperations: false,
    rollbackReopenedDirectSupportOrCampaignSensitiveAccess: false,
  };
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    executeReplay();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'A5 scratch integration failed.');
    process.exitCode = 1;
  }
}
