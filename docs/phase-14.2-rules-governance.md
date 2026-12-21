# Phase 14.2 — Rules Management & Governance

Phase 14.2 extends the Phase 09 Rules Center. It does not replace its version model, publish ordering, user acknowledgements, or the Phase 08 announcement delivery mechanism.

## Governance controls

- A rule draft save, publish and discard now requires an internal reason (8–500 characters). The database validates it independently of the browser.
- The reason is written to append-only admin activity records. Dedicated audit triggers capture before/after row snapshots; explicit business events also record the reason.
- The new `rules.audit` permission is granted only to roles already holding `rules.manage`. Existing Super Admin authorization remains implicit. No new admin role or Super Admin is created.
- `admin_rule_audit_history` checks `rules.audit` in the database, scopes results to one rule set, paginates results, and returns only the reason—not request IP or user-agent fields.
- `/admin/al-task-rules/<id>/audit` displays the records to authorized administrators. The audit route is hidden and blocked without the permission.

## Preserved behavior

- Published rule versions remain immutable and cannot be deleted.
- Draft revisions remain optimistic-lock protected.
- Versions publish in order and retain their effective dates.
- Important published changes continue to create exactly one linked Phase 08 announcement and use the existing notification batch delivery.
- User acknowledgements remain tied to the exact published version.
- No wallet, campaign, service-price, commission or worker-reward behavior is changed.

## Migration

Apply `supabase/migrations/20261221135437_phase14_2_rules_governance.sql` once after the Phase 14.2 commit is integrated. The matching rollback restores the original Phase 09 RPC signatures and audit trigger wiring but intentionally retains already-written append-only audit records.

## Verification checklist

1. Sign in as a role that has `rules.manage`: the rule editor requires a reason to save, publish or discard.
2. Open a rule and select **View rule change history**. Check each event's actor, timestamp, reason and before/after snapshot.
3. Sign in as a read-only `rules.view` administrator: the audit link is absent and the audit RPC rejects access.
4. Confirm a published version still cannot be edited or deleted.
5. Confirm an important rule publication still links to one announcement and `/account/rules/<versionId>`.
