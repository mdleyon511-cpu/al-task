# AL Task — Phase 11 Closure

Phase 11 (Profile, User Settings and Media Management) is complete in code after Phases 11.1–11.5.

## Phase summary
- 11.1 — Profile overview, safe profile loading, and editable profile foundation.
- 11.2 — Account preferences: language, time zone, preferred workspace and reduced motion.
- 11.3 — Private avatar upload, PNG/JPEG validation, metadata sanitisation, owner-bound paths, short-lived signed URLs and best-effort cleanup.
- 11.4 — Account security: current-password verification for credential changes, email confirmation, security information and sign-out of other sessions.
- 11.5 — Privacy preferences: private-by-default profile-sharing choices, owner-only storage and safe save flow.

## Existing protections preserved
- Profile and user_preferences RLS remain owner scoped (with existing permission-controlled admin profile reads).
- The private profile-avatars bucket is not made public.
- No public profile SELECT policy or anonymous profile SELECT grant is added.
- Date of birth, gender, postcode, login email and security information are excluded from future sharing controls.
- Wallet, balances, campaigns, tasks, role links and existing critical RPC permissions are not changed.

## Database changes
- Phase 11.2: 20261219095138_phase11_user_settings.sql.
- Phase 11.3: 20261219100159_phase11_profile_avatars.sql.
- Phase 11.5: 20261219121916_phase11_privacy_preferences.sql.
- Phase 11.1 and 11.4 required no migration.

## Verification status
- Phase-specific regression tests and pgTAP database tests are included in the repository.
- Pull-request CI results are the source of truth for full npm test, integration-helper, lint, typecheck and production build checks.
- Live browser verification is deferred until the website is deployed; it is not part of this code handoff, but remains in the post-deployment checklist.
