import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  A5_EXCLUSIONS,
  buildFinanceExcludedCampaignSchema,
  buildFinanceExcludedCampaignPolicyBlock,
  buildSafePhase02BusinessFunctions,
  buildFinanceExcludedPhase06,
  buildFinanceExcludedPhase07,
  buildFailClosedPhase07Rollback,
  buildSafePhase06Rollback,
} from '../../scripts/qa/phase-a5-phase06-07-scratch-replay.mjs';
import { validateScratchDatabaseUrl } from '../../scripts/qa/phase-a4-nonfinancial-scratch-replay.mjs';

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('A.5 uses only the exact disposable PostgreSQL 17.12 loopback database', () => {
  const accepted = validateScratchDatabaseUrl(
    'postgresql://postgres:local-only@127.0.0.1:5432/al_task_a4_scratch',
  );
  assert.equal(accepted.hostname, '127.0.0.1');
  assert.equal(accepted.pathname, '/al_task_a4_scratch');

  for (const unsafe of [
    'postgresql://postgres:secret@db.example.supabase.co:5432/al_task_a4_scratch',
    'postgresql://postgres:secret@127.0.0.1:5433/al_task_a4_scratch',
    'postgresql://postgres:secret@127.0.0.1:5432/postgres',
    'postgresql://service_role:secret@127.0.0.1:5432/al_task_a4_scratch',
    'postgresql://postgres:secret@127.0.0.1:5432/al_task_a4_scratch?sslmode=require',
  ]) {
    assert.throws(() => validateScratchDatabaseUrl(unsafe));
  }

  assert.ok(A5_EXCLUSIONS.includes('supabase/seed.sql'));
  assert.ok(A5_EXCLUSIONS.some((item) => item.includes('wallet')));
  assert.ok(A5_EXCLUSIONS.some((item) => item.includes('Phase16')));
});

test('A.5 campaign schema keeps opaque nullable references but removes wallet FKs', () => {
  const original = read('supabase/migrations/20261105120600_campaigns_tasks.sql');
  const result = buildFinanceExcludedCampaignSchema(original);

  assert.match(result, /charge_transaction_id\s+uuid,/i);
  assert.match(result, /reward_transaction_id\s+uuid,/i);
  assert.doesNotMatch(result, /references\s+public\.wallet_transactions/i);
  assert.match(result, /create table public\.campaigns/i);
  assert.match(result, /create table public\.task_submissions/i);
});

test('A.5 Phase02 task/campaign grants are column-scoped and original owner/Admin RLS policies remain', () => {
  const original = read('supabase/migrations/20261105120900_rls_policies_grants.sql');
  const result = buildFinanceExcludedCampaignPolicyBlock(original);

  assert.match(result, /create policy campaigns_select_own/i);
  assert.match(result, /create policy campaigns_select_admin/i);
  assert.match(result, /create policy tr_select_own/i);
  assert.match(result, /create policy ts_select_own/i);
  assert.match(result, /create policy tir_update_admin/i);
  assert.match(result, /grant select \(id, campaign_code/i);
  assert.match(result, /grant select \(id, campaign_id, worker_id, reservation_id/i);
  assert.doesNotMatch(result, /grant select on public\.task_submissions\s+to authenticated/i);
  assert.doesNotMatch(result, /reward_transaction_id/i);
  assert.doesNotMatch(result, /charge_transaction_id/i);
});

test('A.5 extracts only reviewed non-financial Phase02 task RPCs', () => {
  const original = read('supabase/migrations/20261105120800_business_functions.sql');
  const result = buildSafePhase02BusinessFunctions(original);

  for (const safe of [
    'private.close_campaign',
    'public.get_available_tasks',
    'public.reserve_task',
    'public.submit_task',
    'public.report_task_issue',
    'public.get_my_tasks',
  ]) {
    assert.match(result, new RegExp('create or replace function ' + safe.replace('.', '\\.') , 'i'));
  }

  for (const denied of [
    'launch_campaign',
    'private.apply_wallet_transaction',
    'create_deposit_request',
    'request_withdrawal',
    'admin_review_submission',
    'complete_automatic_review',
  ]) {
    assert.doesNotMatch(result, new RegExp(denied, 'i'));
  }
  assert.match(result, /grant execute on function public\.reserve_task\(uuid\) to authenticated/i);
  assert.match(result, /grant execute on function public\.submit_task\(uuid, text, text\) to authenticated/i);
});

test('A.5 Phase06 removes finance-coupled Admin RPCs and all direct service_role table grants', () => {
  const original = read('supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql');
  const result = buildFinanceExcludedPhase06(original);

  for (const denied of [
    'public.get_my_campaign_stats',
    'public.admin_get_campaign',
    'public.admin_review_queue_submission',
    'public.admin_review_pro_campaign_request',
    'public.admin_dashboard_stats',
    'private.apply_wallet_transaction',
  ]) {
    assert.doesNotMatch(result, new RegExp('create or replace function\\s+' + denied.replace('.', '\\.'), 'i'));
    assert.doesNotMatch(result, new RegExp('grant execute on function\\s+' + denied.replace('.', '\\.'), 'i'));
  }

  assert.match(result, /grant select \([\s\S]*?advertiser_price_snapshot[\s\S]*?\) on public\.campaigns to authenticated/i);
  assert.doesNotMatch(result, /grant select \([\s\S]*?charge_transaction_id/i);
  assert.doesNotMatch(result, /grant select \([\s\S]*?unspent_amount_at_close/i);
  assert.doesNotMatch(result, /grant select on public\.(network_account_screenshots|campaign_events|pro_campaign_requests)[^;]*to service_role/i);
  assert.doesNotMatch(result, /grant select on public\.(network_account_screenshots|campaign_events|pro_campaign_requests)[^;]*to authenticated,\s*service_role/i);

  for (const safe of [
    'public.search_available_tasks',
    'public.get_task_details',
    'public.cancel_task_reservation',
    'public.create_pro_campaign_request',
    'public.admin_list_campaigns',
    'public.admin_list_submissions',
  ]) {
    assert.match(result, new RegExp('create or replace function\\s+' + safe.replace('.', '\\.'), 'i'));
  }
});

test('A.5 Phase07 retains session RPCs but removes service_role direct table access', () => {
  const original = read('supabase/migrations/20261201120100_phase07_support_helpdesk.sql');
  const result = buildFinanceExcludedPhase07(original);

  assert.match(result, /create or replace function public\.support_create_ticket/i);
  assert.match(result, /create or replace function public\.support_reply/i);
  assert.match(result, /create or replace function public\.admin_support_add_note/i);
  assert.match(result, /grant execute on function[\s\S]*to authenticated/i);
  assert.doesNotMatch(result, /grant select on public\.support_internal_notes, public\.support_attachments, public\.support_ticket_events to service_role/i);
});

test('A.5 rollback patches preserve the A3 fail-closed boundary', () => {
  const phase07 = buildFailClosedPhase07Rollback(read('supabase/rollback/20261201120000_phase07_rollback.sql'));
  const phase06 = buildSafePhase06Rollback(read('supabase/rollback/20261124120000_phase06_rollback.sql'));

  assert.match(phase07, /support tables remain RLS-enabled and direct API access stays revoked/i);
  assert.match(phase07, /alter table public\.support_tickets enable row level security/i);
  assert.match(phase07, /alter table public\.support_messages enable row level security/i);
  assert.match(phase07, /revoke all on table public\.support_tickets, public\.support_messages from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(phase07, /grant select on public\.support_tickets, public\.support_messages to authenticated/i);
  assert.doesNotMatch(phase07, /create policy st_(select|insert|close|update)/i);
  assert.doesNotMatch(phase07, /create policy sm_(select|insert)/i);

  assert.match(phase06, /revoke select on table public\.campaigns from public, anon, authenticated, service_role/i);
  assert.match(phase06, /grant select \(id, campaign_code, advertiser_id/i);
  assert.doesNotMatch(phase06, /grant select on table public\.campaigns to authenticated/i);
});

test('A.5 SQL test and both final invariant files are rollback-oriented and finance-excluded', () => {
  const testSql = read('supabase/tests/phase_a5_phase06_07_scratch_test.sql');
  const pre = read('tests/fixtures/phase-a5/post-replay-invariants.sql');
  const post = read('tests/fixtures/phase-a5/post-rollback-invariants.sql');

  assert.match(testSql, /begin;/i);
  assert.match(testSql, /rollback;\s*$/i);
  assert.match(testSql, /set local session_replication_role = replica/i);
  assert.match(testSql, /public\.reserve_task/i);
  assert.match(testSql, /public\.submit_task/i);
  assert.match(testSql, /public\.support_create_ticket/i);
  assert.match(testSql, /public\.admin_support_add_note/i);
  assert.match(testSql, /synthetic\/a5\/worker-proof\.png/i);
  assert.doesNotMatch(testSql, /insert into public\.wallets/i);
  assert.doesNotMatch(testSql, /private\.apply_wallet_transaction/i);
  assert.match(pre, /service_role has unintended direct SELECT/i);
  assert.match(post, /legacy support direct table access was reopened/i);
  assert.match(post, /safe campaign\/task column allow-list was not preserved/i);
});
