# Phase 13.4 — Admin Analytics

## Route and access

- Admin route: /admin/analytics-revenue
- Required permission: analytics.view
- Existing Finance Admin and Super Admin roles already include analytics.view; no role or permission seed was changed.
- The server page calls requireAdmin("analytics-revenue", ...). The database RPC repeats the permission check using auth.uid() and the admin_user_roles → admin_role_permissions → admin_permissions relationship.

## Reporting filters

The date range is inclusive, UTC-based, and limited to 366 calendar days. Daily, Monday-start weekly, and monthly buckets are supported. Invalid or impossible calendar dates are rejected before the RPC call. Empty buckets are returned as zero values so charts do not hide quiet periods.

## Metric definitions

### Current platform snapshot

- Registered, active, restricted and suspended users are current profiles counts.
- Worker and Advertiser accounts are distinct current assignments in user_roles. One profile may hold both roles, so these two figures are not mutually exclusive.
- Currently unresolved support tickets count tickets whose current status is neither resolved nor closed.

### Events within the selected dates

- New users use profiles.created_at.
- New Worker / Advertiser roles use user_roles.created_at.
- Tasks submitted use task_submissions.submitted_at.
- Approved / rejected reviews use task_submissions.reviewed_at and current paid / rejected status.
- Tickets created use support_tickets.created_at; resolved tickets use coalesce(resolved_at, closed_at).
- Deposits, campaign charges, worker rewards and withdrawal payouts are actual wallet-ledger entries filtered by wallet_transactions.created_at. Deposits and rewards use available_delta; campaign charges use its negative; withdrawal payouts use the negative reserved_delta of withdrawal_payout.

### Campaign launch cohort

Campaigns are selected by campaigns.launched_at. Campaign status cards show each selected campaign's current status, not its historical status at the end of the selected date range. Campaign capacity and full budget_total are taken from this launch cohort.

- Worker reward allocation = worker_reward_snapshot × quantity_total ÷ 1,000.
- Platform commission allocation = platform_commission_snapshot × quantity_total ÷ 1,000.
- These two allocation figures are launch-time budget components. Commission allocation is not recognised platform revenue, realised profit, or wallet cash flow.
- The network table groups the selected campaign cohort. Its task figures are current lifetime submission-status totals for those campaigns, not only submissions made inside the date filter.

### Task timing

The platform task activity cards count all submissions made during the selected dates. Review approval and rejection cards count review decisions made during the selected dates, which can relate to submissions from an earlier period. The awaiting-review figure is the current state of submissions made during the selected dates. These independent event clocks are intentionally not presented as a single reconciled funnel.

## Database security and data minimisation

- Public RPC: public.get_admin_platform_analytics(date,date,text), SECURITY INVOKER, empty search_path, authenticated execute only.
- Internal helper: private.get_admin_platform_analytics_internal(date,date,text), SECURITY DEFINER, empty search_path, derives its actor from auth.uid(), and checks analytics.view for every call.
- Anonymous and service roles have no function execute grants; anonymous has no private-schema usage. Authenticated private-schema usage is limited to the guarded helper call.
- No new broad table grants or RLS policies were added.
- The response contains aggregate counts, ledger sums and network aggregates only. It does not return email addresses, usernames, user ids, wallet transaction rows, target URLs, proof paths, screenshots, proof notes, or request destinations.

## Validation notes

The live SQL was tested in a rollback-only transaction using the existing Super Admin session before applying the migration. Live DB verification checks function security attributes, pinned search paths, execute grants, and daily/monthly bucket output. The production DB currently has no campaign, task-submission or wallet-transaction rows, so populated campaign and financial aggregation still requires production activity to validate against real transactions. The pgTAP suite is committed but depends on the pgTAP extension being installed in the test database.
