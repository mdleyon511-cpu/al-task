# Phase 19.5 — Production Safety, Release Governance & Final Security Verification

## Scope

This phase adds an automated, read-only production release policy audit and hardens the migration approval path against symlink-based path escapes. It does not deploy the application, alter GitHub repository settings, execute SQL, or change Supabase/Vercel configuration.

## Production release policy

Run the command npm run qa:production-safety.

The audit reads .github/workflows/release-preflight.yml and fails closed unless all of the following remain true:

- workflow_dispatch is the only release trigger;
- the release job is restricted to main;
- only staging and production can be selected;
- the job is scoped to the selected GitHub Environment;
- the workflow checks out the exact commit SHA selected for the dispatch;
- the GitHub token permission is only contents: read;
- the job invokes the non-mutating release preflight;
- privileged values are not passed through NEXT_PUBLIC_* names;
- the workflow contains no production deployment, database reset, migration execution, schema drop, table truncate, or direct auth/public table deletion command.

The audit also runs as part of the existing tests/phase19/*.test.mjs test selection. Regression tests deliberately mutate the workflow text to confirm that unsafe triggers, permissions, target choices, missing Environment gates, and destructive commands are rejected.

## Migration path hardening

The Phase 19.4 preflight already requires explicit migration approval and SQL files under supabase/prechecks/ and supabase/rollback/. This phase additionally resolves each path through the filesystem and confirms that the real target remains inside its approved folder. A symlink that points outside the approved folder is rejected. The check remains read-only and does not execute SQL.

## Production governance controls still requiring repository-owner setup

The GitHub connector used for this change does not expose repository protection/Environment settings. These controls must be reviewed and configured in GitHub:

- Protect main: require pull requests, required quality/security status checks, block force pushes and branch deletion, and include administrators in the rules where available.
- Create or review the production Environment: require an independent reviewer, prevent self-review if supported, and restrict deployment branches to main.
- Keep staging and production secrets separate; never copy production database or SMTP credentials into staging.
- Enable secret scanning and push protection where available, review Dependabot alerts, and revoke/rotate any credential that may have been exposed.
- Keep production database migrations a separate, reviewed operator action. Never add supabase db reset, an automatic production migration command, or destructive SQL to a deploy workflow.
- Maintain tested backup/restore evidence and an incident rollback contact before authorizing a real launch.

A green source-policy audit does not prove that GitHub branch protection, Environment reviewers, secret scanning, staging infrastructure, or a real database restore drill are configured. Those remain explicit release gates.

## Verification boundary

The automated checks are source-level policy tests. They do not access or mutate production data and do not prove a production deployment is safe to launch. Phase 20 must still verify application workflows, staging, backups/recovery, legal/policy review, monitoring, and operational readiness before a GO decision.
