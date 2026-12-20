# Phase 13.3 — Advertiser Analytics

## Scope

Add a server-gated Advertiser Analytics page at /advertiser/analytics with date filters, campaign performance, task delivery/review outcomes, network breakdown and campaign spend reporting. Existing campaign launch/close and wallet transaction behavior is not changed.

## Date semantics

The selected inclusive UTC calendar range filters campaigns by launched_at. Daily, weekly and monthly trend buckets group campaigns by their UTC launch date. Submission, approval, rejection and awaiting-review numbers are current lifetime-to-date totals for each campaign launched in the selected period, not just submissions that happened inside the launch-date window. The page labels this distinction directly.

The range is limited to 366 inclusive calendar days. Empty trend buckets are preserved. The page shows the most recent 10 launched campaigns in the selected cohort.

## Metric definitions

- Campaign count and status totals use campaigns launched in the selected range.
- Task submissions are counted from task_submissions rows that belong to the selected advertiser's campaigns.
- Approved tasks are submissions in paid status; rejected tasks use rejected; awaiting review includes in_queue and pending.
- Fulfillment rate is submitted tasks divided by total campaign quantity.
- Review approval rate is approved divided by approved plus rejected. Awaiting-review tasks are excluded from that denominator.
- Campaign spend charged is the full budget_total recorded at launch. The existing close_campaign function explicitly records that closed-campaign funds are not refunded; unspent_amount_at_close is informational and is not subtracted from charged spend.

## Security design

Advertisers can read their own campaigns through the existing campaigns RLS policy, but task_submissions has no advertiser-facing SELECT policy and contains worker proof metadata. This phase deliberately does not add such a policy.

The exposed public.get_my_advertiser_analytics(date,date,text) RPC is SECURITY INVOKER, accepts no owner ID, and is executable only by authenticated users. It calls a private SECURITY DEFINER aggregate helper. The private helper:
- checks auth.uid() is present;
- selects campaigns only where advertiser_id = auth.uid();
- joins task_submissions only to those already owner-scoped campaigns;
- returns aggregate metrics and sanitized campaign summaries only;
- does not return proof paths, proof notes, target URLs, worker IDs, or other raw submission rows;
- pins an empty search_path and is not in an API-exposed schema.

The private schema already has USAGE for authenticated, and helper EXECUTE is granted only to authenticated while PUBLIC, anon and service_role are revoked.

## Verification limits

Node tests, integration-helper tests, ESLint, TypeScript and production build are run in GitHub Actions. The pgTAP suite is committed for database testing but no pgTAP execution is claimed unless the extension is installed and the suite is run.

At implementation audit time, the live database had zero campaigns, zero submissions and zero wallet transactions. Empty-result behavior can be verified, but populated advertiser performance accuracy and production-load benchmarks require representative campaign history.

Live browser testing is deferred until the website is released.
