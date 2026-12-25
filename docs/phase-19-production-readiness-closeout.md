# Phase 19 — Production Readiness Closeout

**Status:** repository implementation is merged; production launch readiness remains conditional on the owner-controlled items below.

## Verified repository and CI evidence

- Phase 19.1 through 19.5 implementation is on main.
- Phase 19.5 merge commit: 6ddb54303c387e0d29c845ef36adbd73dfea64d5.
- Post-merge quality workflow run #207 completed successfully: validate and Chromium browser jobs both succeeded.
- The quality workflow runs dependency audit, regression/integration tests, ESLint, TypeScript, production build, bounded loopback smoke and browser tests.
- This closeout adds scheduled CodeQL analysis and weekly Dependabot version-update configuration for npm and GitHub Actions.

## Live Supabase read-only verification

Project: al-task (wcflyotjvxekzfwgrzmr), organization plan: Free.

- Project status: ACTIVE_HEALTHY.
- 61/61 public tables have RLS enabled; zero public tables without RLS.
- 131 public SECURITY DEFINER functions have an explicit search_path configuration.
- Zero public SECURITY DEFINER functions are executable by anon.
- 126 public SECURITY DEFINER functions are executable by authenticated; Supabase Advisor reports this as a warning. Sample admin RPC bodies (admin_adjust_wallet, admin_review_deposit, admin_analytics_summary) call private.require_admin_permission(...). The helper requires a signed-in user and checks the requested permission through private.has_admin_permission. Do not bulk-revoke authenticated execution: the admin UI depends on these RPCs. A complete function-by-function review remains a manual security sign-off item.
- Supabase Auth leaked-password protection is reported disabled. The current organization is on the Free plan; Supabase documents this feature as available on Pro and above. No plan upgrade or paid resource was initiated.
- 50 applied migrations are present; latest is 20261224164549_phase19_2_db_integrity_restore.
- The project has only its default main branch in the current branch listing; no separate staging database was verified.
- No non-production full backup/restore drill was executed in this closeout.

## Repository-owner actions still required

### GitHub repository settings

- [ ] Open Settings → Branches and protect main (or create a branch ruleset).
- [ ] Require pull requests before merging; prevent force pushes and branch deletion.
- [ ] Require successful validate and browser checks from AL Task — Quality & Security Checks.
- [ ] Keep the production release Environment restricted to main, require an independent reviewer and prevent self-review where supported.
- [ ] Enable Dependabot alerts and Dependabot security updates.
- [ ] Enable secret scanning and push protection where available; review any existing alerts and rotate exposed credentials.
- [ ] Review the first CodeQL result before treating code scanning as operational.

The connected GitHub integration could read the repository and rulesets (the rulesets list was empty), but the classic branch-protection endpoint returned HTTP 403 and no settings-write action is available here. Do not interpret this as proof that classic branch protection is absent; verify it directly in repository Settings.

### Staging and Vercel

- [ ] Connect the Vercel integration before inspecting or changing deployment settings.
- [ ] Provision a separate staging deployment/hostname and separate environment variables.
- [ ] Provision a separate non-production Supabase project or approved isolated database target. Do not point staging at production.
- [ ] Configure GitHub Environments named staging and production with different secrets; production should require an independent reviewer.
- [ ] Run the release-preflight workflow for staging and then authenticated staging smoke/browser checks.

No Vercel credentials, staging deployment, or separate staging Supabase project was available during this work. Supabase development branches can incur compute charges; no paid branch or project was created.

### Backup, restore and Auth settings

- [ ] Complete a full database backup/restore drill into a disposable non-production target and save the timestamp, migration head, object/storage checks, row-count comparisons and restore evidence.
- [ ] Confirm retention and recovery-point objectives in the Supabase dashboard.
- [ ] Review Auth password security settings. Leaked-password protection is currently unavailable on the Free plan according to Supabase documentation; decide independently whether a plan change is justified.
- [ ] Re-run Supabase Security Advisor after the staging and Auth configuration work, then manually review authenticated-executable SECURITY DEFINER RPCs without removing intentional admin permissions.

## Important links

- Supabase password security: https://supabase.com/docs/guides/auth/password-security
- Supabase managing environments: https://supabase.com/docs/guides/deployment/managing-environments
- Supabase production security checklist: https://supabase.com/docs/guides/security/production-checklist
- GitHub Dependabot version updates: https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-version-updates
- GitHub Dependabot security updates: https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-security-updates

## Launch gate

NO-GO for public production launch until the owner-controlled GitHub protections, isolated staging environment, restore drill, and final security review are completed. The CI/code implementation being green is necessary, but it is not a substitute for those controls.
