# Phase 20.2 — Production Environment & Launch Preparation

**Review date:** 25 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Base commit:** `2121a265f84fe888f774207fa6e17b8d235eda49`  
**Status:** Repository-side launch preparation implemented. Production environment remains unconfigured; public release is not approved.

## 1. What was implemented

### Canonical URL, metadata and search indexing

- Root metadata now uses the configured `NEXT_PUBLIC_SITE_URL` as its canonical metadata base when it is valid.
- Production canonical URL resolution accepts only the HTTPS origin configured by the owner. It never derives a production canonical address from a request Host or forwarded header.
- Added `/sitemap.xml` with only the public homepage and official support page. Login, signup, account, dashboard, API and admin routes are excluded.
- Added `/robots.txt` allowing public pages while disallowing account, worker, advertiser, admin, API and authentication routes from crawler discovery.
- When the canonical origin is missing or invalid, the sitemap returns no URLs and the robots response omits its sitemap reference instead of inventing a production hostname.
- The release preflight already requires `NEXT_PUBLIC_SITE_URL` to be an HTTPS origin and checks it against the explicitly selected deployment hostname. No production value was guessed or committed.

### Public support information

- Added a public `/support` page backed by the existing public website settings.
- Added an always-visible Support link to the public site footer.
- The page only displays support email and website values actually configured in Admin → Website Settings.
- If no contact method is configured, it clearly tells visitors the official contact details are not yet available. No fake email, address or support URL is shown.
- Added English and Bangla copy for the support page.

### Error monitoring

- The application already includes privacy-minimised request-error persistence through `recordRequestError` and the `service_record_platform_error` RPC. It stores an allow-listed route, route type, method, error name and digest; raw error messages, stacks, cookies, headers and query strings are not persisted.
- The existing instrumentation statically imported a Node-only database logger into a module Next.js evaluates for Edge as well as Node runtimes. Updated the request-error hook to lazy-load the persistence module only when `NEXT_RUNTIME === "nodejs"`.
- This follows Next.js runtime-specific instrumentation guidance and removes the Node-only import from the Edge instrumentation path. This is a code/build correction, not proof that hosted Vercel runtime logs are collecting successfully.
- Vercel runtime-log inspection cannot be completed until an AL Task Vercel project and deployment exist.

## 2. Current production environment facts

### Vercel

The connected Vercel account was inspected on 25 December 2026:

- Team plan: Hobby.
- The only Git-linked project returned was `openshop`.
- No Vercel project linked to `mdleyon511-cpu/al-task` exists in the connected team.
- No AL Task deployment, production domain or Vercel runtime log source was available.

No Vercel project was created or deployment started. Linking the repository before its production and staging environment variables are configured could trigger automatic deployments on future pushes, so project creation is deliberately deferred. The first production host may use the Vercel `.vercel.app` domain; a custom domain can be added after the owner chooses it.

### Supabase

- Production project `al-task` (`wcflyotjvxekzfwgrzmr`) is currently `ACTIVE_HEALTHY`.
- Its branch listing contains only the default production `main` branch.
- No separate non-production database/branch was verified.
- No production settings, secrets, data or database objects were changed for this phase.

### Required environment variables

The repository's `.env.example` already identifies `NEXT_PUBLIC_SITE_URL` as required in production. The Phase 19.4 preflight validates the site URL, deployment hostname, Supabase project reference, server-only Supabase/SMTP/CAPTCHA/cron secrets and staging/production separation.

Do not put any privileged value in a `NEXT_PUBLIC_*` variable. Configure environment-specific values directly in the hosting dashboard after a separate staging and production target have been approved. Do not copy production credentials into staging.

## 3. Legal documents — owner approval required

No approved public Terms of Service or Privacy Policy exists in the repository. The signup page intentionally has no terms checkbox because approved legal text is unavailable.

These documents must not be published until the platform owner supplies and approves the actual legal/business details. At minimum, legal review needs:

- The legal operator/controller name, business address, official contact channel and applicable jurisdiction.
- Eligibility and age requirements for Workers and Advertisers.
- The actual worker reward, advertiser charge, commission, wallet, withdrawal, cancellation, refund, failed-task and dispute rules.
- The data categories collected by AL Task (profile and account data, linked network handles, verification evidence, task proofs, payment/withdrawal references, support messages, security events and device/IP information), their purposes, providers, retention periods and deletion process.
- Cross-border processing/hosting, applicable processor disclosures, account closure and privacy-rights request process.
- Prohibited task and campaign rules, moderation/appeal process, third-party social network independence and limitation/dispute terms.

No legal entity, address, privacy retention period, refund promise, age threshold, governing law or statutory guarantee has been invented in this phase. Do not treat the platform rules page as a substitute for legal Terms or a Privacy Policy.

## 4. Backup and recovery status

Repository backup tooling is present:

- `scripts/backup/create-supabase-logical-backup.ps1` exports database roles, schema, data and a review-only Auth/Storage policy source file.
- `scripts/backup/create-supabase-storage-backup.mjs` exports Storage objects and verifies SHA-256 checksums.
- `scripts/backup/restore-supabase-storage-backup.mjs` checks the source project is different from the target, validates local object checksums before connecting, requires an explicit non-production confirmation, avoids overwrite, and verifies uploaded objects again.

The tooling is not the same as a verified recovery capability:

- No production data was downloaded into this agent environment.
- No export was run because that would create a sensitive copy of real user/Auth/business records and requires owner-controlled secret handling and secure off-site storage.
- No disposable non-production Supabase target is configured.
- No full database + Auth + Storage restore drill has been performed.
- No RPO/RTO, encryption location, retention schedule or recovery owner has been approved.

Backup/restore remains a critical NO-GO gate until the owner runs and records a complete restore drill into a disposable non-production project. Never run `supabase db reset` or a database restore against the linked production project.

## 5. Validation

Phase 20.2 adds regression coverage for:

- production HTTPS canonical URL validation and rejection of missing/invalid origins;
- exclusion of private routes from sitemap and robots;
- support page behavior when contact settings are missing;
- dynamic Node-only instrumentation loading;
- legal-document publication remaining explicitly blocked.

The production build must also be checked for the previous Node-only Edge instrumentation import warning. The existing CI job runs dependency audit, regression tests, integration-helper tests, lint, TypeScript, production build and local route/performance smoke. The dedicated Chromium suite runs the selected local component interactions; it does not create a hosted deployment.

## 6. Remaining owner-controlled launch checklist

- [ ] Create/approve the AL Task Vercel project only after confirming the team, Git repository, automatic production branch and deployment behavior.
- [ ] Configure staging and production GitHub Environments with separated variables/secrets; keep production deployment approval independent.
- [ ] Provision a separate non-production Supabase project/database and separate credentials. Confirm any cost before creating paid resources.
- [ ] Configure the initial `.vercel.app` hostname and set `NEXT_PUBLIC_SITE_URL` consistently in the intended deployment environment.
- [ ] Set the real support email and support website in Admin → Website Settings.
- [ ] Supply and approve Terms of Service and Privacy Policy; then publish those routes and add them to sitemap/navigation.
- [ ] Complete a database + Auth + Storage restore drill in a disposable non-production target; document timestamps, migration head, object checksums, row counts, grants and RLS.
- [ ] Confirm that the deployed application error records and host runtime logs are being collected, retained and reviewed by a named operator.
- [ ] Complete HTTPS, deployment checks, branch protection, secret scanning, backup retention and support/incident ownership before any public launch.

## 7. Safety boundary and release decision

- No Vercel project, preview deployment or production deployment was created.
- No Supabase migration, production SQL, database export, restore, project or branch creation was run.
- No production secret, SMTP credential, Auth user, wallet balance, payment record or Storage object was accessed or changed.
- No draft legal promise was published.

**Phase 20.2 conclusion:** repository-side SEO, robots, sitemap, support and instrumentation preparation is implemented. Production configuration, approved legal pages, staging separation, support contacts and restore evidence remain outstanding. The public production release decision remains **NO-GO**.
