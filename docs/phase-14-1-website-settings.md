# Phase 14.1 — Website Settings & Configuration

## Scope

This part completes the six Website Settings items in the AL Task roadmap:

1. Platform name
2. Logo reference
3. Support information
4. Website configuration (description, default language, time zone)
5. Maintenance mode
6. Public announcement banner settings

Rules Management, Service & Network Management, and Admin Role/Permission Management remain in later Phase 14 parts.

## Admin experience

The existing \`/admin/website-settings\` section now renders a typed settings form instead of a raw JSON editor. Admins with \`settings.view\` can inspect current configuration; only a user holding \`settings.manage\` can submit changes.

The form saves all six setting records atomically, requires a change reason, and requests explicit confirmation when enabling maintenance mode or a public announcement. The Admin Activity Log records each changed row with before/after data and the supplied reason.

## Public behaviour

- Platform name, logo reference and description are rendered in the public site footer.
- The configured language is applied to the public content region; a user's saved language preference takes priority.
- Logo reference, support email/link and support note appear in the site footer.
- A configured announcement appears as a compact site-wide banner. Scheduled and audience-targeted announcements continue using the existing Announcement Centre.
- Maintenance mode routes normal visitor pages to \`/maintenance\` and returns HTTP 503 for API requests.
- Admin, login/signup/recovery, auth callbacks, the maintenance page itself, Next assets and scheduled announcement cron routes remain available.

The default time zone is persisted and exposed as a root data attribute for site-wide date components. Existing per-user time-zone preferences remain higher priority when present.

## Security

- Public reads are limited by RLS to rows marked \`is_public = true\`.
- Direct \`INSERT\`, \`UPDATE\` and \`DELETE\` grants on \`site_settings\` are revoked from \`authenticated\`.
- The public RPC is \`SECURITY INVOKER\` with an empty search path.
- The private writer is \`SECURITY DEFINER\`, has an empty search path, derives identity from \`auth.uid()\`, re-checks \`settings.manage\`, and performs the six writes in one transaction.
- Anonymous and service roles cannot call the writer.
- Values are validated server-side; links allow only same-site paths or HTTPS. No service credentials or secrets are stored.
- Existing Admin role assignments and permission ownership are untouched. No default Admin or Super Admin is created.

## Database deployment

Migration: \`20261221130743_phase14_1_website_settings.sql\`

Precheck: \`supabase/prechecks/phase14_1_website_settings_precheck.sql\`

Database contract: \`supabase/tests/database/32_phase14_1_website_settings.test.sql\`

Rollback (manual, owner-reviewed only): \`supabase/rollback/20261221130743_phase14_1_website_settings_rollback.sql\`

The rollback deliberately retains website configuration values. Do not apply it as part of a routine deployment.

## Verification

The repository CI runs unit/regression tests, integration-helper checks, ESLint, TypeScript and production build. The production migration ledger and permission matrix should be checked after the migration is applied. A real signed-in Admin browser pass remains a separate final check.
