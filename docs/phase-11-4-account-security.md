# Phase 11.4 — Account Security & Session Management

## Scope
- Protected account security page with verified Auth user information.
- Change password only after confirming the current password through Supabase Auth.
- Email change request only after confirming the current password; the new email is not treated as active until the configured Auth confirmation flow completes.
- Sign out other active sessions while preserving the current browser session.
- Fixed, user-safe error messages; no raw Auth errors or secrets are rendered.
- Security actions use the current Auth session and server-side rate limiting.

## Security boundaries
- No password, user ID, role, or permission is trusted from browser-controlled identity fields.
- Passwords are validated in a pure server-shared module and sent only to Supabase Auth.
- Email confirmation redirects are constructed from the validated server site URL and an internal account destination.
- Session revocation uses Supabase Auth's supported \`scope: "others"\`; the app does not query or expose \`auth.sessions\`.
- No new database tables, RPCs, grants, Storage policies, or migrations are needed.
- Notification preferences remain in the existing Phase 08 notifications area and are not duplicated here.

## Files
- \`src/lib/security/core.ts\`
- \`src/lib/security/flows.ts\`
- \`src/app/(protected)/account/security/page.tsx\`
- \`src/app/(protected)/account/security/actions.ts\`
- \`src/components/security/AccountSecurityForms.tsx\`
- \`tests/account-security/security.test.mjs\`

## Manual verification
1. Sign in with a confirmed email/password account and open \`/account/security\`.
2. Try a wrong current password. No credential change must occur.
3. Change the password with the current password and matching new password. Sign in using the new password after a fresh sign-in.
4. Request an email change and complete the confirmation email flow. Verify the account email remains unchanged until confirmation finishes.
5. Open AL Task in another browser session, sign out other sessions from the first browser, and verify the other session is eventually rejected after its access token expires while the current browser remains signed in.
6. Verify an account without an email/password identity sees clear provider-specific instructions instead of unusable credential forms.

## Release checks
- \`npm test\`
- \`npm run lint\`
- \`npm run typecheck\`
- \`npm run build\`
- Supabase Auth sign-out / email-confirmation behavior verified against the project's configured Auth settings.
