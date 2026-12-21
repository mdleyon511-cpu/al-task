# Phase 14.3 — Service & Network Management

## Completed
- Network administration can change availability, display order and the minimum public-post threshold through a permission-checked RPC. The code catalogue remains the source of the supported 20 network identities and slugs; the existing order is not silently changed.
- Super Admin can add services from the static supported-network list. New services always start disabled.
- Service metadata can be edited without changing the network association or service slug.
- A service can only be enabled when its network is enabled and it has one active instruction revision.
- Instruction edits create immutable numbered revisions. Previous revisions remain in history and audit records contain the change reason.
- Price management uses a dedicated price-only RPC. It updates only the three price columns and computes advertiser price as worker reward plus platform commission.
- Finance Admin receives services.view and rewards.manage, but not services.manage. Finance can inspect the catalogue and edit prices only; it cannot change metadata, enable a service or revise instructions.
- Authenticated clients no longer have direct INSERT/UPDATE/DELETE privileges on networks or services. All writes use SECURITY DEFINER RPCs with an empty search path and database permission checks.
- The shared audit trigger records changeReason with before/after values.

## Preserved business rules
- Existing network accounts, account evidence, campaigns, wallet transactions and worker rewards are not deleted or rewritten.
- Campaign launch-time prices and instruction snapshots remain untouched. The migration does not update any campaign rows.
- The services_price_split constraint remains in place and the RPC validates the same equality before updating.
- A minimum-post threshold update affects future verification only; historical evidence keeps its captured required threshold.
- Existing network ids and service slugs are immutable in the service settings RPC.

## Migration and data seeding
- Migration: 20261221154334_phase14_3_service_network_governance.sql
- Rollback: supabase/rollback/20261221154334_phase14_3_service_network_governance_rollback.sql
- Database contract: supabase/tests/database/34_phase14_3_service_network_governance.test.sql
- The seven approved Phase 06 service mappings remain in supabase/seed/phase06_required_services_seed.sql. This is a separate owner-reviewed seed and is not automatically executed by this migration. Optional mappings remain proposed and are not invented.
- The live catalogue had 20 enabled networks and 0 services before this phase. No service mappings or prices are auto-seeded by the migration.
