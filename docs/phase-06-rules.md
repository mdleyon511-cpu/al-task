# Business rules (Tasks, Campaigns, Wallet, Pro)

**Pricing per 1,000 (advertiser / worker / AL):** Like 4/2/2 · Comment 7/4/3 · X Reply 7/4/3 · Bluesky Reply 7/4/3 · Telegram Join Channel 7/4/3 · VK Add Friend 7/4/3 · Share only 13/6/7 · X/Twitter Retweet 13/8/5 · GitHub Star 4/2/2 · GitHub Fork 4/2/2 · Start Bot (all networks) 5/3/2. Integer arithmetic only (`src/lib/pricing/core/pricing.ts`). Share is not Retweet. Pro: $5 per 100 accounts (worker $2, AL $3).

**Worker tasks:** only tasks for the worker’s verified network accounts; empty list says exactly `No task available at this time`; reservation is atomic (the last slot goes to one worker); one submission per worker per task; another task may be started while one is in review; a rejection never returns the slot; reward credited exactly once (idempotent ledger); 10 distinct reports remove the task and cancel reservations; Approval Rate = Approved ÷ Total Submitted (shown “—” before the first submission).

**Advertiser campaigns:** networks in the approved order; search; “View N Services”; cost breakdown (advertiser cost, worker pool, AL revenue); max 10,000 units; full charge at launch in one transaction with the campaign and price/instruction snapshots; no edits; cancel is final and non-refundable.

**Wallet:** Add Funds $5–$500 (quick $5/10/50/100/250/500); USDT-BEP20, TRX (real recorded quote, required amount rounded up), USDT-TRC20; tx hash required; credited only by an Admin after checking the chain. Withdrawal: BEP20 min $3, TRC20 min $5; manual payout; $0 platform fee; network fee deducted; rejection returns the amount minus a $1 penalty. No hard-coded address or rate; all balance changes go through the ledger function.

**Pro:** categories Instagram, TikTok, Facebook, Telegram, Threads, Android App Download; manual Admin approval; the advertiser can neither set nor see the per-worker reward.
