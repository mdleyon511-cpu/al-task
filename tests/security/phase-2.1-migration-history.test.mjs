import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const migrationsDir = resolve(root, 'supabase/migrations');
const readMigration = (name) => readFileSync(join(migrationsDir, name), 'utf8');
const readRepoFile = (name) => readFileSync(resolve(root, name), 'utf8');

const recoveredPhase10 = [
  ['20261219055922_phase10_account_appeals_trust.sql', '11cb55eef97fbcda3ae2f16a586a755d'],
  ['20261219071843_phase10_trust_user_read_api.sql', 'fba08b9f900f9cd1fad5a432b0202d06'],
  ['20261219072030_phase10_evidence_path_hardening.sql', '8256626ebea25546422dc452234c6f37'],
  ['20261219072908_phase10_restriction_state_safety.sql', '4bdbef09c23b8ed6989d4b39bacd91ac'],
];

test('all migration filenames have unique 14-digit versions in chronological order', () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();
  const versions = files.map((name) => {
    const match = name.match(/^(\d{14})_[a-z0-9_]+\.sql$/);
    assert.ok(match, `invalid migration filename: ${name}`);
    return match[1];
  });

  assert.equal(new Set(versions).size, versions.length, 'migration versions must be unique');
  assert.deepEqual(versions, [...versions].sort(), 'migration filenames must sort by timestamp');
});

test('recovered Phase 10 source files match the Production ledger statement digests', () => {
  for (const [filename, expectedMd5] of recoveredPhase10) {
    const actualMd5 = createHash('md5').update(readMigration(filename), 'utf8').digest('hex');
    assert.equal(actualMd5, expectedMd5, `${filename} must match the stored Production statement`);
  }
});

test('Phase 10 creates account_reports before Phase 16.4 consumes it', () => {
  const creatorName = '20261219055922_phase10_account_appeals_trust.sql';
  const consumerName = '20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql';
  const creator = readMigration(creatorName);
  const consumer = readMigration(consumerName);

  assert.match(creator, /create table public\.account_reports\s*\(/i);
  assert.match(consumer, /alter table public\.account_reports/i);
  assert.ok(creatorName.slice(0, 14) < consumerName.slice(0, 14));
});

test('Phase 05/06 reconciliation precheck is SELECT-only', () => {
  const sql = readRepoFile('supabase/prechecks/phase05_06_reconciliation_precheck.sql')
    .replace(/--.*$/gm, '')
    .trim();
  const statements = [];
  let current = '';
  let inSingleQuotedString = false;

  // SQL string literals may contain semicolons (for example, a descriptive label).
  // Split only on statement terminators outside single-quoted literals.
  for (let i = 0; i < sql.length; i += 1) {
    const character = sql[i];
    if (character === "'" && inSingleQuotedString && sql[i + 1] === "'") {
      current += "''";
      i += 1;
      continue;
    }
    if (character === "'") inSingleQuotedString = !inSingleQuotedString;
    if (character === ';' && !inSingleQuotedString) {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  if (current.trim()) statements.push(current.trim());

  assert.equal(statements.length, 8, 'precheck should contain the eight documented read-only queries');
  for (const statement of statements) {
    assert.match(statement, /^(with|select)\b/i, 'precheck statements must begin with WITH or SELECT');
    assert.doesNotMatch(
      statement,
      /\b(insert\s+into|update\s+\w|delete\s+from|alter\s+table|create\s+table|drop\s+policy|truncate\s+table|grant\s+\w|revoke\s+\w)\b/i,
      'precheck must not contain a data or schema mutation',
    );
  }
});

test('Phase 05/06 files remain classified as migrations requiring object-level reconciliation', () => {
  const phase05 = readMigration('20261117120000_phase05_network_account_management.sql');
  const phase06 = readMigration('20261124120000_phase06_tasks_campaigns_admin.sql');
  const identifiers = readMigration('20261124120100_phase06_canonical_identifier.sql');
  const storage = readMigration('20261124120200_phase06_storage.sql');

  assert.match(phase05, /create table public\.network_account_events/i);
  assert.match(phase05, /insert into public\.network_account_events/i);
  assert.match(phase06, /create table public\.pro_campaign_requests\s*\(/i);
  assert.doesNotMatch(phase06, /create table if not exists public\.pro_campaign_requests/i);
  assert.match(identifiers, /update public\.user_network_accounts/i);
  assert.match(identifiers, /private\.identifier_backfill_log/i);
  assert.match(storage, /drop policy if exists al_evidence_read_own/i);
});
