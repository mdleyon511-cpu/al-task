# A.5.4 — Private Task-Proof Storage Lifecycle Scratch Review

**Date:** 27 December 2026  
**Status:** Scratch integration PASS; Draft PR pending independent review  
**Parent:** A.5.3 Draft PR #86  
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Scope delivered

- Added the forward-only migration `20261227120000_phase_a5_4_worker_proof_path_binding.sql`. It replaces the existing `public.submit_task(uuid,text,text)` definition with a database-level proof-path binding check.
- The proof path must use the authenticated Worker ID, the exact reservation ID, and a UUID filename with one of the validated `png`, `jpg`, or `webp` extensions. A direct RPC caller cannot register a path in another Worker folder or under a different reservation.
- Kept the already-existing Phase02 migration `20261105120800_business_functions.sql` unchanged. A.5.4 does not rewrite historical migration history or checksum content.
- Reused the existing private `task-proofs` bucket and A.3.4 owner / `task_reviews.view` read policy. No browser INSERT/UPDATE/DELETE policy or anonymous read policy is introduced.
- Preserved all three A.3.4 evidence read policies and both A.5.1 Support read policies. A.5.4 does not re-run A.3.4, because doing so after A.5.1 would remove the legacy Support policy names that this baseline explicitly verifies.
- Reused the existing authenticated server-action upload path, active-account check, cleanup on failed database submission, and registered-evidence authorization route. The route source contract limits signed evidence URLs to 60 seconds and sets no-store response caching.
- Added a scratch runner, rollback-only SQL regression, source-contract tests, package script, and a dedicated GitHub Actions workflow.

## Validation evidence

GitHub Actions:
- [A.5.4 full scratch workflow — Run #52089797463](https://github.com/mdleyon511-cpu/al-task/actions/runs/52089797463) — success; validates the code and forward migration.
- [Final workflow configuration check — Run #52089983597](https://github.com/mdleyon511-cpu/al-task/actions/runs/52089983597) — success; validates the final workflow configuration and the same complete replay sequence.

Both runs replay the following in one isolated PostgreSQL 17.12 service database:

| Gate | Tests | Passed | Failed |
| --- | ---: | ---: | ---: |
| A.4 source contracts | 7 | 7 | 0 |
| A.5.1 Support | 7 | 7 | 0 |
| A.5.2 Phase06 schema | 9 | 9 | 0 |
| A.5.3 Worker RPC | 8 | 8 | 0 |
| A.5.4 Storage/path contracts | 9 | 9 | 0 |
| Existing Worker task + Admin evidence regressions | 27 | 27 | 0 |

A.5.4's rollback-only SQL transaction additionally exercises:
- two Worker reservations/submissions and their canonical private proof paths;
- rejection of another Worker's folder and a mismatched reservation path through the forward-migrated RPC;
- anonymous read/upload denial and authenticated browser-upload denial;
- owner-only Worker visibility, moderator visibility with `task_reviews.view`, and denial to Support Admin without that permission;
- orphan Storage metadata not being registered as a task submission;
- preservation of the two A.5.1 Support policies;
- rollback of all synthetic Auth/profile/admin/campaign/submission/Storage metadata rows.

Final scratch invariants: `3|5|0|0|0` — three private evidence buckets, five expected authenticated SELECT policies, zero remaining Storage object metadata rows, zero synthetic Auth users, and zero synthetic task submissions. The scratch report also confirms `pathBindingMigrationExecuted: true`, `physicalStorageUploads: false`, `stagingTouched: false`, and `productionTouched: false`.

## Explicit limits

This is database scratch integration and source-contract evidence, not a live Supabase Storage HTTP integration test:
- No physical object bytes were uploaded.
- Supabase Storage upload/download HTTP behavior, signed URL creation/expiry, and actual hosted bucket behavior were not exercised in this scratch replay.
- The existing application upload/cleanup/evidence-route behavior is inspected by source contracts and the existing Node regression suites; it is not represented as a live browser or hosted-project test.
- No Staging or Production migrations/data were applied, and no Staging/Production credentials were used.
- No wallet, ledger, deposit, withdrawal, payment, campaign charge, reward settlement, real-money action, real email, cron execution, or background-job activation occurred.

## Review and release gates still open

- This branch is stacked on A.5.3 branch `security/phase-a5.3-nonfinancial-task-rpcs-2026-12-27`; review/merge sequencing must retain that dependency.
- Draft PR #86 remains the parent A.5.3 review. A.5.4 is also intended to remain Draft until an independent reviewer examines the combined changes.
- Issue #72 remains open. Required owner-controlled environment/security settings, trusted independent review, Staging runtime verification, seed decisions, legal/privacy and operational approval, backup/recovery approval, and final Go/No-Go remain outside this code-only task.
- Do not describe this work as Production-ready or approve a Production launch from these scratch results alone.
