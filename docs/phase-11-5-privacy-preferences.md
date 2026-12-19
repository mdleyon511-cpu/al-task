# Phase 11.5 — Privacy Preferences

## Included
- Protected account privacy page at /account/privacy.
- Profile visibility: Private (default) or Verified AL Task members (future-facing).
- Separate opt-in controls for country/city, occupation, hobby and primary device.
- All sharing controls default to off.
- Server-side allow-list parsing, verified-session identity, rate limiting and fixed error messages.
- Owner-only save RPC using SECURITY INVOKER, auth.uid(), RLS and narrow column grants.
- Node regression tests and pgTAP database tests.

## Privacy and security boundaries
- AL Task does not currently expose a public/member profile page. These preferences are stored for a future member-profile feature only; saving them does not make profile data visible today.
- The migration does not modify profiles RLS, profile SELECT grants, avatar Storage policies, roles, permissions, balances, wallet functions, or task/campaign functions.
- Date of birth, gender, postcode, login email, account-security information and private avatar are not covered by profile-sharing preferences.
- Existing profile avatars remain in the private profile-avatars bucket and continue to use short-lived owner-bound signed URLs.
- The write RPC derives its user id only from auth.uid(); no browser-supplied user id is accepted.

## Database migration
- supabase/migrations/20261219121916_phase11_privacy_preferences.sql
- Adds five fields to the existing owner-scoped user_preferences table.
- Adds public.save_my_privacy_preferences(...), a SECURITY INVOKER RPC.
- No new table or public profile read policy is created.

## Verification
- tests/privacy/core.test.mjs covers validation, safe row normalisation, rate limiting, safe errors, RPC payload and wiring.
- supabase/tests/database/25_phase11_privacy_preferences.test.sql covers defaults, owner RLS, RPC validation and access boundaries.
- Full repository CI checks run on the pull request if GitHub Actions is enabled for this repository.
- Live browser/account verification is intentionally deferred until the website is deployed, as requested.

## Release criteria
- The migration is recorded in the project's Supabase migration history.
- GitHub Actions test, integration-helper, lint, typecheck and production build checks pass.
- After deployment, verify the privacy settings page with a test account and confirm no public profile page or cross-user profile read becomes available.
