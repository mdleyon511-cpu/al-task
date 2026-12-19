# Phase 10 — Live database contract

The connected AL Task Supabase project already records the four Phase 10 migrations below:

- \`20261219055922 phase10_account_appeals_trust\`
- \`20261219071843 phase10_trust_user_read_api\`
- \`20261219072030 phase10_evidence_path_hardening\`
- \`20261219072908 phase10_restriction_state_safety\`

The application must use the **live schema and RPC names** below. An earlier, un-applied Phase 10 branch migration used a different draft schema and must not be replayed over this database. The canonical live tables are \`account_appeals\`, \`account_appeal_evidence\`, \`account_appeal_events\`, \`account_appeal_internal_notes\`, \`account_restrictions\`, \`account_reports\`, \`account_report_events\`, and \`account_report_internal_notes\`.

## User RPCs

- \`trust_my_overview()\`
- \`trust_my_appeal(uuid)\`
- \`trust_my_reports()\`
- \`trust_submit_appeal(text, uuid, uuid, text, text)\`
- \`trust_add_appeal_evidence(uuid, text, text, text, integer, text)\`
- \`trust_withdraw_appeal(uuid)\`
- \`trust_submit_account_report(text, text, text)\`

## Reviewer RPCs

- \`trust_admin_list_appeals(text, text, text, boolean, integer, integer)\`
- \`trust_admin_get_appeal(uuid)\`
- \`trust_admin_reviewers()\`
- \`trust_assign_appeal(uuid, uuid)\`
- \`trust_decide_appeal(uuid, text, text, text)\`
- \`trust_admin_add_appeal_note(uuid, text)\`
- \`trust_admin_list_reports(text, text, text, boolean, integer, integer)\`
- \`trust_admin_get_report(uuid)\`
- \`trust_assign_report(uuid, uuid)\`
- \`trust_resolve_report(uuid, text, text, text)\`
- \`trust_admin_add_report_note(uuid, text)\`
- \`trust_admin_list_restrictions(text, text, integer, integer)\`
- \`trust_restrict_account(uuid, text, text, text, integer, boolean, boolean, text)\`
- \`trust_lift_restriction(uuid, text)\`

The permission codes are \`trust_appeals.view\`, \`trust_appeals.review\`, \`trust_reports.view\`, \`trust_reports.review\`, and \`trust_accounts.restrict\`. The private evidence bucket is \`account-appeals\` (PNG/JPEG/WebP, 5 MB maximum). Evidence paths are registered in \`account_appeal_evidence.object_path\`.

## Safety invariants

- Reports are confidential. A report count or coordinated activity is context for a reviewer only and never changes \`profiles.account_status\`.
- Only a human reviewer can decide appeals or impose/lift account restrictions.
- Permanent restriction is accepted by the database only with an emergency basis and the stronger user-management permission.
- A verification appeal approval reopens the network verification request for a **fresh manual verification**; it does not mark the social account as verified.
- A restriction appeal approval lifts only the appealed restriction. The profile becomes active only when no other active restriction remains.
- Internal reviewer notes are never returned by user-facing RPCs.
- Evidence is served only after the caller's session, permission/ownership, and registered object path are verified; signed links expire quickly.

The live project did not have the original four SQL source files committed in the repository when Phase 10 integration began. They are therefore documented here rather than reconstructed inaccurately or replayed. The additive migration \`20261219084000_phase10_restricted_support_review.sql\` only adds the restricted-user Support review path; it does not recreate the existing appeal schema.
