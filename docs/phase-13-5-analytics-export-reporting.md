# Phase 13.5 — Analytics Export & Reporting

## Scope

This phase adds browser-generated downloads and a print-friendly report to the existing Admin, Worker and Advertiser Analytics pages. It does not create another analytics query or change any database permissions.

## Available actions

- **Export CSV:** UTF-8 with BOM and RFC-style quoted cells, so spreadsheet applications can open the file. The file contains separate, clearly labelled sections for summary, trend and the relevant role-specific tables.
- **Export JSON:** A versioned report with scope, selected UTC period, grouping, generated timestamp, sections and metric definitions.
- **Print / Save PDF:** Uses the browser's native print dialog. Choose **Save as PDF** in that dialog. A print stylesheet hides filters and export controls, shows the report date context, removes shadows and keeps table headings readable.

Downloads use date-scoped filenames such as al-task-advertiser-analytics-2026-12-01-to-2026-12-21.csv.

## Report contents

### Worker
- Task submission and review summary.
- Daily / weekly / monthly activity and reward-credit trend.
- Latest 20 credited task rewards returned for the selected period.

### Advertiser
- Campaign status, capacity, submissions, approvals, fulfillment, approval rate and charged budget.
- Campaign launch trend.
- Network breakdown.
- Latest 10 campaigns returned for the selected launch-date range.

### Admin
- Current platform account and role snapshots.
- Date-scoped new users, role assignments, campaigns, task submissions, review decisions and support activity.
- Selected campaign-cohort budget and allocation figures.
- Actual wallet-ledger deposits, campaign charges, rewards and withdrawal payouts.
- Platform trend and network breakdown.

## Metric definitions and privacy

Exports reuse the validated analytics data already loaded for the current signed-in session. No service-role key, new database RPC, extra fetch, user identifiers, contact details, proof metadata, target URLs or individual wallet transaction rows are added.

Every report carries the selected date range and UTC timezone. The report notes preserve each analytics page's existing definitions—for example, review decisions use their review date, submission counts use their submission date, and campaign launch cohorts are distinguished from current lifetime status totals.

Campaign commission allocation is labelled as a budget allocation, not recognised revenue or realised profit. Worker reward exports contain only the current user's own analytics and the latest 20 reward credits already returned to that page. Advertiser exports contain the current advertiser's campaign data only.

CSV text cells beginning with spreadsheet formula characters are prefixed as text to mitigate formula injection. Exact money values are converted to formatted strings before export; no floating-point conversion is introduced.

## Motion and print accessibility

- A short fade-and-rise entrance motion and small button hover response are used.
- Existing reduced-motion settings and prefers-reduced-motion disable those animations.
- Controls are keyboard accessible with visible focus states and the download status is announced through an aria-live region.
- The print stylesheet hides navigation/filter/export controls and renders only the report content.

## Validation

Automated tests cover CSV escaping, formula injection, JSON structure, date-scoped filenames, the three report builders, client-only data handling and print/reduced-motion hooks. GitHub Actions runs the repository's full test suite, integration-helper suite, ESLint, TypeScript and production build.
