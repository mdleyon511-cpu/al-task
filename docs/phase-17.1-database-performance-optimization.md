# Phase 17.1 — Database Performance & Optimization

**Status:** both additive index migrations have been applied to production and post-checked. All 30 new indexes are valid and ready. No rows were deleted or rewritten.

## Project baseline (23 December 2026)

- Project: `al-task`, PostgreSQL 17.12, Supabase region `ap-southeast-1`.
- `pg_stat_statements` is already installed. Its statistics window begins on 5 November 2026.
- The highest accumulated statements in the captured snapshot were predominantly PostgreSQL/Supabase catalogue inspection, backup internals, and timezone catalogue reads. The available workload did not yet identify a representative slow AL Task user query; query tuning should not be guessed from those samples.
- The database is still small. Most core application tables had very low estimated row counts at the time of inspection.
- The connection snapshot showed 14 total sessions against `max_connections = 60`, with one active session and five idle sessions. No connection-pool pressure was evident, so connection settings were not changed.

## Changes in this part

The live catalog audit found 27 single-column foreign keys without an index beginning with the FK column. The first migration adds 27 ordinary B-tree indexes across appeal, report, restriction, Admin attribution, announcement, guide, notification, and rule-history tables. A follow-up migration adds three full composite indexes for the guides, platform-rules, and rule-acknowledgements composite foreign keys flagged by the linter.

The migration:
- adds indexes only; it does not change foreign keys, data, RLS policies, roles, or existing indexes;
- uses a short lock timeout and bounded statement timeout;
- preserves every existing unique, partial, composite, and query-specific index;
- has separate rollback scripts that drop only indexes created by their matching migrations.

The remaining `task_submissions.ts_reservation_matches` lint finding is covered by the existing unique index `ts_reservation_key(reservation_id)`. Since `reservation_id` is unique, the FK lookup can match at most one child row; adding a duplicate three-column index would add write and storage cost without a practical lookup benefit. This intentional exception remains documented.

## Existing query and pagination protections

The current application already has bounded reads:
- Worker task discovery requests 20 rows per page; the database RPC clamps the page size to at most 50 and validates the offset.
- Worker submission history is limited to 50 rows.
- Advertiser campaign history is limited to 100 rows.
- The existing `campaigns_advertiser_launched_range_idx` supports advertiser-scoped campaign ordering by `launched_at DESC`; `ts_worker_idx` supports worker submission history.

No duplicate indexes were added for these paths.

## Monitoring and what remains open

Slow-query observation is available through the already-installed `pg_stat_statements` extension. Use aggregate fields first; avoid copying raw SQL text or user-supplied values into reports.

Example read-only snapshot:

```sql
select queryid, calls,
       round(mean_exec_time::numeric, 2) as mean_exec_ms,
       round(total_exec_time::numeric, 2) as total_exec_ms,
       rows, shared_blks_hit, shared_blks_read, temp_blks_written
from pg_stat_statements
order by total_exec_time desc
limit 20;
```

The Supabase linter now reports one remaining unindexed-FK warning for `task_submissions.ts_reservation_matches`, which is covered by the existing unique `ts_reservation_key(reservation_id)` index. It also reports multiple permissive SELECT policies on 27 tables. They are deliberately not rewritten in this sub-phase: admin and owner access can overlap, and changing those predicates requires a separate semantic/RLS review. Before this optimization, the linter reported 105 indexes as unused; it now reports 135, including the 30 new indexes that have not yet been exercised by representative traffic. The current production workload is too small to justify dropping indexes. An index can be required for a future feature or a rare cleanup path even when current scan counts are low.

## Data retention

No time-based purge was introduced. Financial transactions, wallet records, task evidence, review history, appeals, support records, and Admin audit logs must not be removed without an approved retention schedule and legal/product review. Existing notification expiry metadata and the Phase 16 temporary-file cleanup queue remain the only existing expiry/cleanup mechanisms in scope here. A future retention policy must distinguish disposable operational data from records required for disputes, accounting, and security investigations.

## Validation

- SQL contract test: checks all 30 new indexes are present and valid, plus the existing unique reservation index, pagination, and query-statistics contracts.
- Read-only precheck: captures index definitions, table estimates, query aggregates, and connection state.
- Rollbacks: remove only the 27 single-column FK indexes or the three composite FK indexes, respectively; neither deletes application rows nor alters constraints.
- CI must pass unit/regression tests, integration-helper tests, ESLint, TypeScript, and production build before merge.

A meaningful before/after latency comparison still requires representative application traffic. The current snapshot is a baseline, not a load-test result.
