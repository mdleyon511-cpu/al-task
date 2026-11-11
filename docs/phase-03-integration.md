# Phase 03 — Integration instructions

The complete Phase 01 `src/` tree was **never available** to this work, so integration with it is **prepared, not verified**. Follow these steps on your PC (`C:\al-task`, branch `phase-03-authentication`).

## 1. Unpack outside the project
Extract `al-task-phase03-auth-final.zip` into a temporary folder (e.g. `C:\temp\phase03`). Do **not** extract over the project.

## 2. Dry run (read-only)
```
cd C:\al-task
node C:\temp\phase03\scripts\phase03-integrate.mjs --root .
```
Phase A inspects **everything first** — every patch file against its target path, middleware/proxy files, `package.json` (test script, dependencies), `tsconfig.json`, `.env.example` — and prints the complete plan plus every blocking conflict. It writes nothing. Exit code 0 = no conflicts, 1 = conflicts.

## 3. Apply (only when nothing blocks)
```
node C:\temp\phase03\scripts\phase03-integrate.mjs --root . --apply
```
- **If any blocking conflict exists: exit code 1 and NOTHING is written** — no copied files, no config edits, no `.bak` files.
- If none exists: copies only files that do not exist yet, skips identical files, never overwrites; adds the `test` script to `package.json`, `"allowImportingTsExtensions": true` to `tsconfig.json` (text insert; other options and line endings kept) and the new variable names to `.env.example` (`.bak` copies first). A second run changes nothing.
- It never opens `.env.local`, and never touches `package-lock.json`, dependencies, layout, CSS, home page or Phase 01/02 files.

Blocking conflicts (resolve by hand, then re-run):
| Conflict | What to do |
|---|---|
| differing existing file | Merge by hand; the patch copy is in your unpacked folder. |
| `middleware.ts` / `src/middleware.ts` exists | Next.js 16 uses `src/proxy.ts`. Move its logic into the patch's `src/proxy.ts`, delete the middleware file; exactly one handler may remain. |
| another `proxy.ts` location exists | Merge so one `src/proxy.ts` remains. |
| existing `test` script | Append `&& node --test "tests/auth/*.test.mjs"` yourself. |
| missing dependency (`next`, `react`, `@supabase/ssr`, `@supabase/supabase-js`) | Install versions matching your project (the script never changes dependencies). |
| `tsconfig.json` flag false / no `"noEmit": true,` / invalid `package.json` | Fix by hand as the message says. |

## 4. Optional: reuse the Phase 01 Supabase clients (do after the app builds)
Phase 03 ships its own clients (`src/lib/auth/supabase-{server,browser,proxy}.ts`, `env.ts`) because the Phase 01 ones were not visible. All Phase 03 code imports them only through these files, so consolidation is a 3-file change: make each file re-export your Phase 01 equivalent, keeping the same exported names (`createSupabaseServerClient`, `createSupabaseBrowserClient`, `updateSession`, `getSupabaseEnv`, `authCookieOptions`). Check that your Phase 01 server client uses `getAll/setAll` cookie handlers and `@supabase/ssr`, and that its cookie options match (`sameSite: lax`, `secure` in production). Then run the checks in §5 again. Do not do this blind.

## 5. Checks to run (all still **NOT EXECUTED** by me)
```
npm test           # Node tests (also runnable without installing anything: Node 22.18+/24)
npm run lint
npm run typecheck
npm run build
```
Then manual browser checks: sign up → email link → profile setup; login; wrong password message; resend confirmation; forgot/reset password; logout; open `/account` signed out (redirect to login); edit profile, save, observe values and completion %, refresh the page.

## 6. Environment
Add to `.env.local` (never commit): `CAPTCHA_SECRET` (32+ random chars). For **production** also `NEXT_PUBLIC_SITE_URL=https://your-domain` (required; the app refuses to send e-mail links otherwise). Optional `TRUSTED_IP_HEADER` only if your host guarantees that header.

## 7. Supabase Dashboard (manual)
Site URL, Redirect URLs (`http://localhost:3000/**`, production placeholder), *Confirm email* ON, templates:
- Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/profile/setup`
- Reset password: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`
Keep Supabase's own Auth rate limits enabled.

## 8. Still to verify after merging (cannot be known from here)
Phase 01 client export names/cookie options; presence of an existing proxy/middleware; theme tokens in `globals.css` vs the neutral Tailwind colours used in `src/components/auth/ui.tsx`; whether the root layout provides `<html>/<body>`; whether `/account` or `/profile` already exist as routes.
