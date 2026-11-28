# Verification workflow and 20-network capability matrix

## Workflow
1. Worker opens **Verify this account** (pending / manual-review accounts). The server issues a code `AL-XXXX-XXXX-XXXX-XXXX` (80 bits, Crockford base32, secure random). It is shown **once**; only its SHA-256 is stored; it expires and works once.
2. Worker puts the code in the public bio (or just uploads a screenshot for networks without an adapter).
3. Screenshot (PNG/JPEG/WebP, ≤ 5 MB, 200–8000 px, not animated) is validated by magic bytes, metadata/text chunks are stripped, a SHA-256 of the cleaned bytes detects duplicates (also across users). It goes to the private bucket under `<userId>/…`.
4. OCR (optional `tesseract.js`) only produces a **hint**. Automatic acceptance needs an official/public adapter reading the same code from the real profile.
5. Each real attempt is counted **by the database**; after 3 the account moves to `manual_review`. If an adapter is down, nothing is recorded (no attempt is burned).
6. Admin reviews with 60-second signed links and approves/rejects; `matched` needs recorded evidence (`record_network_account_evidence`, service role only). Decisions are audited.
We never ask for passwords, OTPs, recovery codes, cookies or tokens and never bypass CAPTCHA/anti-bot measures.

## Matrix
| Network | Mode | Source |
|---|---|---|
| Bluesky | automatic | public AppView API |
| GitHub | partial | official REST `/users/{login}` (bio, avatar; public repos as activity proxy); optional `GITHUB_TOKEN` |
| Telegram | partial | public page `t.me/<name>`; layout change → manual review |
| YouTube | optional | YouTube Data API v3 (`YOUTUBE_API_KEY`); otherwise manual |
| Instagram, Threads, X/Twitter, LinkedIn, TikTok, Reddit, SoundCloud, Discord, Quora, Spotify, Facebook, Snapchat, Pinterest, Likee, VK, MAX | manual review | no official public read API without the person’s authorisation; scraping not permitted |
Source of truth: `src/lib/verification/core/capability.ts` (tested).
