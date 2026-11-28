# Admin provisioning and permissions

## No default Admin
Nobody is Admin by default; the first account to sign up is **not** promoted; the website never creates an Admin. Admin membership lives only in `admin_user_roles` (database), is never read from user metadata, the browser or a request payload, and normal users cannot write to it (RLS + privileges, tested).

## Creating the first Admin (owner-controlled)
1. The person signs up and verifies the e-mail.
2. Copy the user id (Supabase → Authentication → Users).
3. Open `supabase/seed/phase06_admin_provisioning_TEMPLATE.sql`, replace the placeholder id and role code, run it in the SQL editor. It **fails** while the placeholder is unchanged, if the user has no profile, or if the role code does not exist. It was tested on a scratch DB.
4. Later Admins are assigned in `/admin/admin-security` by an Admin holding `admin_security.manage` (action `admin-role-assign`). Only a Super Admin can grant or revoke `super_admin`, and the last Super Admin cannot be revoked (database rules from Phase 02). A non-Admin has no write path at all (no privileges, RLS, tested), so nobody can promote themselves from a Worker/Advertiser account. Note: an Admin who already holds `admin_security.manage` can assign non-super roles (including to themselves); give that permission sparingly. Every change is written to the immutable activity log.

## Roles
`super_admin` (everything), `finance_admin`, `moderator`, `support_admin` — each is a set of permission codes in `admin_role_permissions`. Roles/permissions are defined in the Phase 02 migration; Phase 06 adds none silently.

## Permission map (action → permission)
user-status `users.manage` · verify-approve/reject `verification.review` · network-toggle `networks.manage` · service-toggle/prices/instructions `services.manage` · campaign-cancel `campaigns.manage` · submission approve/reject (queue + manual) `task_reviews.review` · report-reviewed/dismiss `task_reports.manage` · pro-approve/reject `pro_campaigns.review` · deposit-approve/reject `deposits.review` · method-edit `payment_methods.manage` · withdrawal-complete/reject `withdrawals.process` · wallet-adjust `wallets.adjust` · announcement-create/toggle `announcements.manage` · guide-toggle `guides.manage` · setting-edit `settings.manage` · admin-role-assign/revoke `admin_security.manage`. Viewing a section needs its own `*.view` permission.

## How it is enforced (never the UI alone)
1. `src/proxy.ts` keeps anonymous visitors out of `/admin` (convenience only).
2. Every admin page/route calls `requireAdmin()` on the server: not an Admin → 404; Admin without the section permission → back to `/admin`.
3. Every mutation goes through the single Server Action `adminAction` → `runAdminAction`: permission first, then rate limit, then field allow-list validation, then the database RPC, which calls `private.require_admin_permission(...)` again. An update must affect exactly 1 row.
4. Reads use the Admin’s own session, so RLS / RPC permission checks apply.
5. The service-role key is never used by Admin pages; only the evidence route uses it, solely to sign a URL after checks.
