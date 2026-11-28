# Private screenshot / evidence storage

- Buckets `network-evidence`, `task-proofs`, `deposit-proofs`: **private**, 5 MB, PNG/JPEG/WebP only. Paths: `<ownerUserId>/<id>/<file>`; storage policies let a user touch only their own folder; Admin read access needs the matching permission.
- Browsers never receive a storage URL. Admin pages link to `/admin/evidence?bucket=…&path=…`. For every request the route: confirms the session with the Auth server → loads the caller’s permissions from the database → `decideEvidence()` (bucket allow-list, strict path shape, no traversal, owner-or-permission) → checks the path is **registered** in the evidence table using the caller’s own session (RLS) → only then signs a **60-second** URL with the service role and redirects (`no-store`). Anything refused answers 400/404 without saying why (no IDOR oracle).
- Code hashes and internal verification data are never returned to the browser.
- Tests: `tests/admin/evidence.test.mjs` (decision logic, 8 tests). NOT RUN here: real Storage signing and expiry (needs Supabase) → manual checklist items 20–22.
