# Manual browser checklist (staging first)
Use three test accounts: worker, advertiser, and an Admin you provisioned.

**Routing/security** 1 Anonymous → `/admin`, `/worker/tasks`, `/advertiser/campaigns` redirect to login. 2 Worker and advertiser opening `/admin` get a 404. 3 Admin without a permission is bounced from that section. 4 Login redirect `?next=` cannot leave the site.
**Verification** 5 Add a Bluesky account → code shown once; reload → not shown again. 6 Wrong screenshot ×3 → Manual review. 7 Re-using another user’s screenshot is refused. 8 Admin opens evidence (link works ~1 minute, then fails).
**Worker** 9 Find Tasks empty → exact text. 10 Search/network filter. 11 Start, submit proof, status In Queue. 12 Cancel. 13 Report; 10 reports from 10 accounts remove the task. 14 My Tasks stats and Approval Rate.
**Advertiser** 15 New campaign: 20 networks in order, search, “View N Services”. 16 Quantity 10,001 refused. 17 Cost breakdown equals the price table. 18 Launch with too little balance → clear error, no charge. 19 Launch → wallet charged once; cancel → no refund.
**Wallet** 20 Add Funds $4 and $501 refused; quick amounts. 21 TRX quote shows rate/source/expiry; tx hash required. 22 Withdrawal BEP20 $2.99 refused; $3 ok; TRC20 min $5; network fee shown; Admin reject returns amount − $1.
**Pro** 23 Request 100 accounts = $5, charged only after Admin approval; no worker reward field visible.
**Admin** 24 All 22 sections open; filters and paging work. 25 Approve/reject a task, deposit, withdrawal, Pro request; each writes an activity-log entry. 26 Support/Notifications/Rules show their “later phase” notice.
**No secrets** 27 View page source / network tab: no service-role key, no storage URLs.
