# Phase 05 — Username / profile-link rules: what is verified and what is not

Checked 2026-11-20 by reading the pages below (via the build tool's web access). A page that could not be read is **not** treated as verification. A syntactically valid link or username is never proof of ownership; ownership is established by the separate verification flow. The hostnames of every network are always enforced (look-alike hosts such as `x.com.evil.example`, `evil-x.com`, user-info, ports and non-http(s) schemes are refused).

Machine-readable form: `rules` on each network in `src/lib/networks/core/catalog.ts`.

| # | Network | Status | Rule implemented | Source |
|---|---|---|---|---|
| 1 | Instagram | unverified | 1–30 of letters, numbers, `.` `_` (widely documented convention) | help page not retrievable |
| 2 | YouTube | **verified** | Handle 3–30 (some scripts fewer), letters/numbers of supported scripts, `_ - .` and middle dot not at start/end; links `/@handle`, `/channel/UC…`, `/c/…`, `/user/…`; non-Latin handles may be percent-encoded | https://support.google.com/youtube/answer/11585688 |
| 3 | Threads | unverified | like Instagram; hosts `threads.net` and `threads.com` | not retrievable |
| 4 | X (Twitter) | **verified** | ≤ 15 chars, letters/numbers/underscore (no minimum stated, none enforced); hosts `x.com`, `twitter.com` | https://help.x.com/en/managing-your-account/x-username-rules |
| 5 | LinkedIn | unverified | `/in/<slug>` or `/company/<slug>`, 1–100 of letters, numbers, `-`, `%` | help pages block automated reading |
| 6 | GitHub | partial | username: alphanumerics + single hyphens, not at start/end, ≤ 39; the link pattern is deliberately more permissive (older accounts). 39 known application routes (`settings`, `login`, `signup`, `about`, `pricing`, `explore`, …) are refused as link and username — a curated list, **not official**, other unknown routes still pass | https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/iam-configuration-reference/username-considerations-for-external-authentication |
| 7 | TikTok | unverified | `/@name`, ≤ 24 of letters, numbers, `.` `_` | support pages disallow automated reading |
| 8 | Telegram | **verified** | 5–32, `A-z` `0-9` `_` (case-insensitive); no first-character rule documented → none enforced | https://core.telegram.org/method/account.checkUsername · https://translations.telegram.org/en/android/settings/UsernameHelp |
| 9 | Reddit | unverified | `/u/` or `/user/` + ≤ 20 of letters, numbers, `-` `_` | not retrievable |
| 10 | SoundCloud | partial | only numbers, letters, `_`, `-` (official; "lowercase" — input is accepted case-insensitively); length not documented → sanity bound 1–100 | https://help.soundcloud.com/hc/en-us/articles/115003567968 |
| 11 | Discord | **verified** | 2–32, `a-z 0-9 _ .`, no two periods in a row, case-insensitive; no public profile link (username only) | https://support.discord.com/hc/en-us/articles/12620128861463-New-Usernames-Display-Names |
| 12 | Quora | unverified | `/profile/<slug>`, 1–100 of letters, numbers, `_ % . -` | no official documentation found |
| 13 | Spotify | unverified | `/user/<id>`; Spotify documents a user id only as "the unique string identifying the user" and does not document the link format or charset → permissive 1–100 | https://developer.spotify.com/documentation/web-api/concepts/spotify-uris-ids (partial) |
| 14 | Facebook | unverified | `/<name>`, 1–50 of letters, numbers, `.`; **`profile.php?id=` links are refused with an explanatory message**: the Phase 02 database derives the account identity from the last path segment, which would be `profile.php` for every such profile (all would collide) | help pages disallow automated reading |
| 15 | Snapchat | **verified** | 3–15, Latin letters/numbers and `- _ .`, starts with a letter, ends with a letter or number; link `/add/<name>` is the commonly shared format (not in the article) | https://help.snapchat.com/hc/en-us/articles/7012349845140-How-do-I-change-my-Snapchat-username |
| 16 | Pinterest | **verified** | 3–30, letters/numbers/underscore, not only numbers | https://help.pinterest.com/en/article/edit-your-profile |
| 17 | Likee | unverified | `/@name` on `likee.video` / `likee.com`, 1–30 of letters, numbers, `.` `_` | no official documentation found |
| 18 | VK | unverified | `/<short name or id123>`, 1–64 of letters, numbers, `_` `.` | not retrievable |
| 19 | Bluesky | **verified** (handle) | AT Protocol handle syntax: ≥ 2 labels of 1–63, letters/digits/hyphen (no leading/trailing hyphen in a label), total ≤ 253, last label not starting with a digit; link `/profile/<handle>` is the common bsky.app form (not defined by the spec); `did:plc:` links are not accepted (enter the handle) | https://atproto.com/specs/handle |
| 20 | MAX | unverified | `max.ru/<name>`, 1–64 of letters, numbers, `. _ -` — everything is an assumption | no official documentation found |

## How a profile link is validated (all networks)
1. Scheme http/https only, no user-info, no port, host must be the network's host or a subdomain of it (look-alikes refused).
2. The path must match one of the network's path patterns (capture group = identifier).
3. The identifier is decoded **strictly**: malformed `%` sequences, invalid UTF-8, or a decoded control character, whitespace or `/` `\` → rejected with an explanatory message (never "keep the original").
4. The identity the database will derive from the link (last path segment, lower-case) must equal the decoded identifier.
5. Network-specific identifier rule: **Bluesky** → handle syntax; **YouTube** → by path type: `/@handle` = verified handle rule, `/channel/UC…` = `UC` + 22 chars (a channel id is not a handle), legacy `/c/` and `/user/` = letters/numbers/marks and `._-·` only (no documented rule, so no length floor); every other **verified** network → its username rule; **unverified** networks → the path pattern only (no invented rule); GitHub → reserved-route list.
6. If a username is also entered it must refer to the same account (compared decoded and case-insensitively).

## Consequences
- **Unverified rules only guard against typos and look-alike hosts.** Minimum lengths that could not be sourced were removed, so a valid account is not rejected for an invented floor. Manual verification stays available for every network.
- **Known limitation (database) — OWNER DECISION REQUIRED:** Phase 02's `private.normalize_network_identifier` lower-cases and takes the last path segment but does **not percent-decode**. `una_live_identifier_key` is unique on `(network_id, normalized_identifier)`, so the same non-Latin channel entered as a literal username (`한글채널`) and as a browser link (`@%ED%95%9C…`) gets two different identifiers and **two users can link it at the same time**. This is reproduced on the real functions (`supabase/tests/manual/phase05-unicode-identity-limitation.test.sql`). **Global duplicate protection for non-Latin handles is therefore NOT guaranteed.** The same applies to any network whose identifier is percent-encoded in links (e.g. LinkedIn slugs with accents). Mitigations that do exist: manual/automatic verification still has to prove ownership; ASCII identifiers are unaffected. A fix needs a Phase 02 function change; a ready, separate, **unapplied** proposal (decoding function, backfill with a restore log, collision abort, rollback, 21 checks) is in `supabase/proposed/`. Effect on existing data: only rows whose stored identifier contains a `%XX` escape change; the proposal aborts if two live rows would collide after decoding.
- **Owner decision needed later:** if the real Phase 02 identity rule should handle `profile.php?id=` or `did:plc:` links, that is a database change for a future phase.
