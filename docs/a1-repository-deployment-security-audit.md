# A.1 — Repository, Deployment & Security Audit

**Audit date:** 26 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Audited baseline:** `main` at `b99b75659c4c8a8b1997136f7ff72f5890cb8178`  
**Status:** Findings recorded; A.1 remains blocked on owner-controlled security and configuration gates. This is not a launch approval.

## 1. GitHub repository and branch governance

- Repository is public and currently allows forking. Confirm that public source visibility and forking are intentional; this audit did not change repository visibility.
- The `main` branch is protected by an active repository ruleset named **Protect main**. It blocks branch deletion and non-fast-forward updates, requires pull requests, and enforces up-to-date checks.
- Required checks are `validate`, `browser`, and `Analyze JavaScript and TypeScript` (CodeQL). No bypass actors are configured; the ruleset reports the current user can never bypass.
- **Important gap:** required approving reviews = 0; no required reviewer or CODEOWNERS review is configured; stale reviews are not dismissed and review-thread resolution is not required. A trusted independent reviewer and at least one approval must be configured before treating PR review as an effective control.
- The dedicated branch-protection endpoint returns 403 to the connected integration. The active ruleset was independently readable, so this is not an assertion that protection is absent.
- `CODEOWNERS` and a repository `SECURITY.md` were not found.
- The connected integration cannot verify repository secret-scanning/push-protection settings, Dependabot alert settings, or GitHub Environment protection rules. Those remain **unverified**, not assumed enabled.

## 2. GitHub automation and dependency updates

- Weekly Dependabot updates are configured for npm and GitHub Actions in `.github/dependabot.yml`.
- The three relevant workflows are active: Quality & Security Checks, CodeQL Security Analysis, and Controlled Release Preflight.
- At the audited main commit, Quality & Security Checks and CodeQL both completed successfully.
- Open Dependabot PRs were not merged:
  - #64 React DOM update: dependency installation failed because React and React DOM peer versions conflict.
  - #65 Supabase CLI update and #68 Node type definitions update: checks passed, but branches are behind the current base and need updating/revalidation.
  - #66 Tailwind/Turbopack update: validation passed but the browser job was cancelled.
  - #67 Next.js update: the regression suite contains an exact-version expectation for the old Next.js version and failed against the proposed update.
  - #70 TypeScript update: the regression suite failed (6 failures in the recorded run); it needs a fresh, rebased CI run and failure review.
- Do not merge dependency PRs solely because a subset of checks passes. Rebase/update, rerun all required checks, and review the dependency diff first.

## 3. Vercel staging project

- Dedicated project: `al-task-staging`, linked to this repository. Project domain: `https://al-task-staging.vercel.app`.
- Latest verified deployment before the latest settings changes was READY for the audited main commit. No source commit or production-project deployment was made during this audit.
- Vercel SSO protection is now set to **all deployment targets**. Password protection remains disabled. The staging site should therefore be treated as private to authorized Vercel team members, not as a public beta URL.
- Project function default region is configured as `sin1` (Singapore), consistent with the staging database's Singapore region. The existing READY deployment predates this region setting; a new deployment is needed for the setting to take effect. It was not triggered because the sensitive environment values could not be independently validated.
- The project reports Node.js `26.x`. Its previous build succeeded; retain this setting only while the deployment build/runtime remains green.
- The fork-protection update was requested, but the subsequent project read did not return a confirming field; treat that setting as unverified.
- Vercel's recent one-hour error aggregation reported no runtime errors; a 30-minute error/fatal log query returned no matching records. Hobby log retention is limited, so this is a narrow observation, not long-term monitoring evidence.

## 4. Vercel environment-variable inventory

The project contains entries for these variables:

- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CAPTCHA_SECRET`
- `CRON_SECRET`

The value of `NEXT_PUBLIC_SITE_URL` was verified as `https://al-task-staging.vercel.app`. Its target was expanded from Production-only to Production + Preview so staging preview deployments have the canonical staging origin.

The remaining five entries are stored as sensitive values. The connected Vercel API did not return their contents; their actual values, validity, and match to the staging Supabase project could not be independently verified. Do not infer that they are blank, and do not paste any secrets into chat.

No `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, or `SMTP_FROM_NAME` entries were present in the staging project's environment inventory. Application SMTP is therefore not configured in this Vercel project inventory. Supabase Auth email SMTP is a separate setting and was not verified here.

## 5. Staging Supabase status

- Staging project `al-task-staging` (`hxidwconbmcspqvjxhti`) reports `ACTIVE_HEALTHY`, region `ap-southeast-1`.
- Five migration-history entries are present. The staging database remains a partial schema, not a complete application database.
- Nineteen public tables were listed and all nineteen had RLS enabled. At this partial-migration point, none of those tables had RLS policies; the linter reports 19 RLS-enabled/no-policy findings.
- Supabase reports two SECURITY DEFINER execution warnings for `public.rls_auto_enable()` (reachable by anon and authenticated roles), plus one unindexed foreign key and 39 unused-index notices. The unused-index findings are not conclusive performance defects on an empty/low-activity staging database.
- No health findings were returned by the health check.
- A small set of administrator catalogue rows and three payment-method configuration rows exist in the partial schema. This audit did not invoke or test any payment, wallet, deposit, withdrawal, or money-movement operation. Those capabilities must remain disabled and are outside this release-readiness approval.

## 6. Release and scheduling configuration

- `.github/workflows/release-preflight.yml` exists and is active as a manual workflow. It references GitHub Environments named `staging` and `production`; their reviewer/ref restrictions could not be read through the connected integration.
- No `vercel.json` was found in the repository. Scheduled Vercel Cron configuration was therefore not verified in the repository; route handlers alone do not prove that schedules are configured.
- Supabase Auth Site URL and redirect allow-list were not readable through the connected Supabase tools and require an owner-side check. The staging callback should be restricted to the staging origin and the intended wildcard path only.

## 7. Owner-controlled gates required to close A.1

1. Confirm that public repository visibility and forking are intentional; otherwise set the appropriate repository visibility/restrictions.
2. Add a trusted independent reviewer and configure the main ruleset to require at least one approval, dismiss stale reviews, and require review-thread resolution. Do not configure a self-review-only gate.
3. Configure and independently verify GitHub `staging` and `production` Environments, including restricted deployment refs and an independent production reviewer.
4. Verify GitHub secret scanning, push protection, Dependabot alerts/security updates, and rotate any credential confirmed exposed.
5. In Vercel, independently verify that the sensitive staging variables point to the staging Supabase project and are valid. Configure separate test SMTP credentials only when an authorized adult operator has selected the provider and mailbox.
6. Verify Supabase Auth Site URL and staging redirect allow-list; confirm that Preview and staging use only staging Supabase credentials.
7. Confirm the new `sin1` region setting with a subsequent successful deployment.
8. Review/update the open Dependabot PRs and obtain fresh green required checks before merging.
9. Complete the later staged database security and migration reviews before any full staging release test.

## 8. Change log and boundaries

Changes made during this audit were limited to the dedicated Vercel staging project:
- SSO protection changed to all deployment targets.
- Function default region set to `sin1`.
- `NEXT_PUBLIC_SITE_URL` target expanded to Production + Preview; its value was unchanged.

No production Supabase project or production Vercel project was changed. No migration was applied during this audit. No secrets were printed or copied into the repository. No live-money functionality was enabled or tested.

**Decision: A.1 is not complete yet. A.2 must not start until the remaining A.1 gates are closed and independently verified.**
