# Phase 19.4 — Staging Environment & Controlled Release Engineering

**Implementation scope:** release preflight, environment-isolation checks, migration approval checks and manual GitHub Environment workflow.  
**Safety boundary:** this phase does not create a Vercel deployment, create a Supabase project, copy production data, or alter production credentials.

## Why this phase is needed

Phase 19.1 hardened the application and audited the live database. Phase 19.2 reconciled database contracts and added guarded backup tooling. Phase 19.3 added automated regression, Chromium interaction tests and a bounded local production-build smoke.

The remaining release-engineering gap is environment separation and an explicit release decision. The repository currently has one quality workflow, no checked-in deployment workflow, and Supabase Preview Branching is disabled for the connected project. A successful local/CI smoke is not proof that a separate staging environment exists.

## What was implemented

### 1. Release preflight

Run `npm run qa:release-preflight -- --target staging` or `npm run qa:release-preflight -- --target production`.

The preflight checks, without making network requests:

- required public and server-only application configuration;
- HTTPS-only public site and Supabase origins;
- the configured public hostname against the selected deployment hostname;
- Supabase URL/project-reference consistency;
- staging hostname and Supabase project separation from production;
- production hostname and Supabase project matching the declared production target;
- server-only SMTP, CAPTCHA, cron and Supabase service-role settings;
- forbidden privileged `NEXT_PUBLIC_*` environment-variable names;
- SMTP TLS port and sender-address format;
- explicit target confirmation;
- when a migration is declared, an explicit migration approval phrase plus an existing SQL precheck and rollback file in their approved repository folders.

The command prints check names and missing/invalid variable names only. It never prints supplied secret values and does not contact a remote host or database.

### 2. Manual release-preflight workflow

`.github/workflows/release-preflight.yml` is manually dispatched from `main`. It selects either `staging` or `production`, binds to a GitHub Environment of the same name, and runs the configuration preflight. If migrations are pending, the operator must explicitly provide the approval phrase and paths to the reviewed precheck/rollback SQL files.

The workflow is deliberately a **preflight only**. It does not deploy code, run a migration, run a database reset, or change a Vercel/Supabase setting. This keeps an unconfigured environment from silently turning into a production deployment.

Configure the GitHub Environments separately:

- Create `staging` and `production` under Repository Settings → Environments.
- Configure environment protection rules. Require an independent reviewer for `production`; keep staging access limited to project maintainers.
- Add the stage-specific variables and secrets listed below.
- Add the two production identity variables to both environments so staging can prove it is not pointing at production.

### 3. Required environment separation

Configure these **GitHub Environment variables** for both `staging` and `production`:

| Variable | Required value |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | HTTPS origin for that environment |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase URL for that environment |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key for that environment |
| `AL_TASK_DEPLOY_HOST` | Hostname matching `NEXT_PUBLIC_SITE_URL` |
| `AL_TASK_SUPABASE_PROJECT_REF` | 20-character Supabase project reference for that environment |
| `AL_TASK_PRODUCTION_DEPLOY_HOST` | Exact production hostname (same value in both environments) |
| `AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF` | Production Supabase project reference (same value in both environments) |

Configure these as **GitHub Environment secrets** separately for each environment:

| Secret | Notes |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key for that environment; never add a `NEXT_PUBLIC_` prefix |
| `CAPTCHA_SECRET` | Unique random value, at least 32 characters |
| `CRON_SECRET` | Unique random value, at least 32 characters |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Separate staging/production SMTP credentials; TLS port 465 or STARTTLS 587 |
| `SMTP_FROM_EMAIL` | Sender configured and verified with the corresponding mail provider |

Do not copy production secrets into staging. Use a dedicated staging Supabase project and test mail account/provider before marking staging as ready. Never use real users, live wallet balances or production payment credentials as test data.

### 4. Migration release gate

When a release includes a database migration, dispatch the workflow with migrations pending and provide:

- the exact SQL precheck under `supabase/prechecks/`;
- the matching rollback SQL under `supabase/rollback/`;
- the explicit approval phrase `I_REVIEWED_PRECHECK_AND_ROLLBACK`.

The preflight only verifies that the approval was explicitly supplied and both referenced files exist in the required folders. It does **not** execute SQL or prove that a migration is reversible. Review the migration and rollback pair, test on a disposable/non-production database, and obtain the production Environment approval before applying it manually.

### 5. Deployment boundary

No Vercel project identifiers, Vercel deployment token, separate staging URL, separate staging Supabase project or staging credentials were available to this change. No deployment was started. Configure the staging project/domain and Vercel environment variables in their own dashboards before using authenticated staging E2E or remote load testing.

The existing remote load-test runner remains staging-only, HTTPS-only, hostname allow-listed and explicitly confirmed. Production load testing remains disabled.

## Verification

The Phase 19.4 regression tests cover:

- valid staging and production configurations;
- shared staging/production host or Supabase project rejection;
- HTTPS and host/project-reference mismatches;
- missing/short secret and SMTP validation;
- prevention of privileged `NEXT_PUBLIC_` variables;
- secret-value redaction in preflight results;
- migration approval and precheck/rollback path confinement;
- unknown target and confirmation mismatch failure.

## Owner setup required before a real staging run

- [ ] Create a separate staging application deployment and hostname.
- [ ] Provision/identify a separate non-production Supabase project.
- [ ] Create GitHub Environments named `staging` and `production`.
- [ ] Add stage-specific variables and secrets.
- [ ] Require an independent reviewer for the production Environment.
- [ ] Run staging preflight and then manual staging smoke/E2E tests.
- [ ] Review and approve migrations independently before any production application.

**Completion boundary:** the repository now has a testable release preflight and an approval-aware manual workflow. Staging is **not** claimed as provisioned or verified until the owner-controlled environment setup above is completed.
