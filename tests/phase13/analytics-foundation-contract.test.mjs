import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261220115515_phase13_analytics_foundation.sql", import.meta.url),
  "utf8",
);

const sql = migration
  .replace(/--[^\n]*/g, "")
  .replace(/\/\*[\s\S]*?\*\//g, "");

const expectedIndexes = [
  "wt_worker_earnings_range_idx",
  "ts_worker_reviewed_range_idx",
  "ts_campaign_submitted_range_idx",
  "campaigns_advertiser_launched_range_idx",
  "campaigns_service_launched_range_idx",
  "profiles_created_range_idx",
  "navr_created_range_idx",
];

test("Phase 13.1 migration creates every planned report-supporting index once", () => {
  for (const name of expectedIndexes) {
    const declaration = "create index if not exists " + name + "\\b";
    const matches = sql.match(new RegExp(declaration, "gi")) ?? [];
    assert.equal(matches.length, 1, name + " must be created exactly once");
    assert.match(sql, new RegExp("comment on index public\\." + name + "\\b", "i"));
  }
});

test("worker reward range index is partial and scoped to reward credits", () => {
  assert.match(
    sql,
    /on public\.wallet_transactions\s*\(user_id, created_at desc\)\s*include\s*\(available_delta\)\s*where transaction_type = 'worker_reward_credit'/i,
  );
});

test("worker completion index uses review time, not submission time", () => {
  assert.match(
    sql,
    /on public\.task_submissions\s*\(worker_id, reviewed_at desc\)\s*include\s*\(status, reward_amount\)\s*where reviewed_at is not null/i,
  );
});

test("campaign and advertiser indexes match the intended date filters", () => {
  assert.match(sql, /on public\.task_submissions\s*\(campaign_id, submitted_at desc\)/i);
  assert.match(sql, /on public\.campaigns\s*\(advertiser_id, launched_at desc\)/i);
  assert.match(sql, /on public\.campaigns\s*\(service_id, launched_at desc\)/i);
});

test("foundation migration is additive and does not alter data access policies", () => {
  assert.doesNotMatch(
    sql,
    /\b(drop|truncate|delete|insert|update|alter table|create table|create view|create policy|grant|revoke)\b/i,
  );
});

test("foundation migration does not create SECURITY DEFINER reporting endpoints", () => {
  assert.doesNotMatch(sql, /security\s+definer|create\s+(or\s+replace\s+)?function/i);
});
