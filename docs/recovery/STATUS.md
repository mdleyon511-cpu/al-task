# AL Task Disaster Recovery — অবস্থা রিপোর্ট (৩১ ডিসেম্বর ২০২৬)

**সারকথা:** ব্যাকআপ ও রিস্টোর ব্যবস্থা তৈরি এবং সিন্থেটিক ডেটায় যাচাই হয়েছে। **Production-এর কোনো ব্যাকআপ এখনো নেই।** Free plan-এ Supabase নিজে ডাউনলোডযোগ্য ব্যাকআপ দেয় না। সিন্থেটিক পরীক্ষা hosted Production রিকভারির প্রমাণ নয়।

অবস্থার অর্থ: VERIFIED = ফল দেখে যাচাই করা, PARTIALLY VERIFIED = শুধু অংশবিশেষ, NOT VERIFIED = পরীক্ষা হয়নি, BLOCKED = মালিকের পদক্ষেপ দরকার, FAILED = পরীক্ষায় মেলেনি।

| # | বিষয় | অবস্থা | প্রমাণ / ব্যাখ্যা |
|---|---|---|---|
| 1 | Production backup | **BLOCKED** | কোনো ব্যাকআপ নেওয়া হয়নি; Production ডেটা এক্সপোর্টে মালিকের অনুমোদন ও secrets দরকার |
| 2 | Database backup | **PARTIALLY VERIFIED** | সিন্থেটিক লোকাল Supabase-এ কাজ করেছে; hosted-এ চলেনি |
| 3 | Auth backup | **PARTIALLY VERIFIED** | সিন্থেটিক ব্যবহারকারীর Auth ডেটা ব্যাকআপ-রিস্টোর হয়েছে; Auth settings inventory hosted-এ চালানো হয়নি |
| 4 | Storage backup | **PARTIALLY VERIFIED** | সিন্থেটিক ফাইলে কাজ করেছে; Production-এর ফাইল কপি করা হয়নি |
| 5 | Restore test | সিন্থেটিক **VERIFIED**, hosted **BLOCKED** | ফাঁকা লোকাল stack-এ রিস্টোর; অনুমোদিত disposable hosted target নেই |
| 6 | DB integrity | সিন্থেটিক **VERIFIED**, Production **NOT VERIFIED** | 2850 schema object, 107টি table content/sequence, 186 foreign key মিলেছে |
| 7 | Auth verification | **PARTIALLY VERIFIED** | password sign-in, user id, RLS, signup trigger মিলেছে; MFA, OAuth, পুরোনো session পরীক্ষা হয়নি |
| 8 | Storage checksum | সিন্থেটিক **VERIFIED** (15/15), Production **NOT VERIFIED** | নতুন synthetic profile-avatar reference ও byte-check; Production file copy হয়নি |
| 9 | Migration replay | replay **VERIFIED** (54/54), Production-এর সাথে মিল **FAILED** | 4 missing, 188 extra, 5 different (নিচে) |
| 10 | Security findings | নিচে দেখুন | |

RPO ও RTO: **মাপা হয়নি**। ড্রিলের 8s ব্যাকআপ ও 2s রিস্টোর ছোট সিন্থেটিক ডেটার, এগুলো RTO নয়।

## Production schema drift — read-only recheck (31 December 2026)

The connected Supabase project metadata was checked again:
- Production is `ACTIVE_HEALTHY`, PostgreSQL 17.12.0.002, with 50 migrations; Phase 05/06 versions `20261117120000`, `20261124120000`, `20261124120100`, `20261124120200` are still absent from its ledger.
- Staging is `ACTIVE_HEALTHY`, PostgreSQL 17.12.0.012, with 13 migrations and a different A.3 history. It remains unsuitable as a blank/equivalent restore target.
- Production's table inventory shows `public.pro_campaign_requests` already exists, so the historical Phase 06 migration's plain `CREATE TABLE` would collide if replayed.
- Production has `private.rate_limit_buckets` from Phase 17.3; do not restore legacy `private.rate_limits` / `public.consume_rate_limit` blindly.
- No Production migration, data mutation or hosted Backup/Restore was run.

See [Phase 05/06 Production reconciliation gate](PHASE05-06-PRODUCTION-RECONCILIATION.md) and the SELECT-only precheck.

## Production ও repository-র অমিল (আগে ঠিক করা দরকার)
- Production-এর migration ledger-এ Phase 05 ও 06-এর migration নেই। ফলে ৫টি table (`network_account_events`, `network_account_screenshots`, `campaign_events`, `private.rate_limits`, `private.identifier_backfill_log`) ও ১৭টি function Production-এ নেই।
- **চলমান অ্যাপের ওপর প্রভাব (কোড পড়ে পাওয়া, লাইভ অ্যাপে পরীক্ষা করা হয়নি):** account verification পেজ ও pipeline `get_my_verification_state`, `issue_verification_code`, `consume_rate_limit` ডাকে, আর account history `network_account_events` পড়ে। এগুলো Production-এ নেই, তাই এই অংশ ব্যর্থ হওয়ার কথা।
- PR #95 verification RPC ও screenshot table ফেরায়, কিন্তু `network_account_events` যোগ করে না।
- Production-এ আছে কিন্তু repo-তে নেই: `public.rls_auto_enable` ও ২টি column grant।
- Phase 10-এর ৪টি migration repo-তে ছিল না; Production ledger থেকে হুবহু (MD5 মিলিয়ে) ফিরিয়ে আনা হয়েছে।
- এই কাজে Production-এ কিছুই বদলানো হয়নি।

## Security findings
1. Repository **public**। কোড ও migration (ফিরিয়ে আনা Phase 10 সহ) সবার জন্য দৃশ্যমান। ব্যাকআপ কখনো এখানে রাখা যাবে না।
2. Supabase advisor: leaked password protection বন্ধ (WARN)।
3. Advisor: signed-in user চালাতে পারে এমন `SECURITY DEFINER` function ১২৬টি (WARN)। এটি নকশা অনুযায়ী হতে পারে; আলাদা রিভিউ দরকার, এই কাজে করা হয়নি।
4. Advisor: ৯টি table-এ RLS চালু, policy নেই (INFO; private table, অর্থাৎ সরাসরি access বন্ধ)।
5. পুরোনো PowerShell ব্যাকআপ টুলে migration history বাদ পড়ে, আর `storage.objects` আগে ঢোকায় পরে ফাইল upload আটকে যায়। নতুন টুল ব্যবহার করুন।
6. স্বাধীন রিভিউতে পাওয়া সমস্যার মধ্যে ঠিক হয়েছে: signal-এ plaintext থেকে যাওয়া, inherited `PG*` variable, দুর্বল যাচাই (এখন content hash, column/schema grant, sequence), যাচাইবিহীন bundle (এখন checksum বাধ্যতামূলক), চলাকালীন ডেটা পরিবর্তন।
7. বাকি সীমাবদ্ধতা: [RUNBOOK.md — Known limits](RUNBOOK.md#known-limits); আংশিক রিস্টোর resume হয় না।
8. নতুন `js-yaml` advisory (high) `npm audit fix` দিয়ে ঠিক হয়েছে (শুধু lockfile)। কিছু moderate dev-dependency advisory রয়ে গেছে।

## চেক (PR #96 latest validated head: 6c599cd3)
| চেক | ফল |
|---|---|
| Synthetic recovery drill (PostgreSQL 17, local Supabase) | পাস — 15/15 Storage checksums; missing referenced avatar refused; restored avatar path/content checked |
| Node test (CI) | 992: 918 পাস, 0 ফেল, **74 skipped** (scratch database env লাগে) |
| Integration-helper test | পাস; আলাদা ধাপের কিছু test skipped |
| ESLint, TypeScript, production build, route smoke, browser test | পাস (CI) |
| লোকাল build | এই sandbox-এ Google Fonts বন্ধ থাকায় ব্যর্থ; CI-তে পাস |
| `npm audit --audit-level=high` | পাস |
| A.6.4 drill, CodeQL | পাস |
| Supabase Preview | **skipped** |
| Hosted backup / restore / Auth inventory | **চালানো হয়নি** |

## 11–12. লিংক
- PR: https://github.com/mdleyon511-cpu/al-task/pull/96
- Recovery drill: https://github.com/mdleyon511-cpu/al-task/actions/runs/52925235398
- Quality & Security: https://github.com/mdleyon511-cpu/al-task/actions/runs/52925235416
- A.6.4: https://github.com/mdleyon511-cpu/al-task/actions/runs/52925235418
- CodeQL: https://github.com/mdleyon511-cpu/al-task/actions/runs/52925235392

## 13. বাকি বাধা
- Production ডেটা এক্সপোর্টের অনুমোদন নেই।
- প্রাইভেট ব্যাকআপ repository, secrets ও age key নেই।
- ফাঁকা disposable restore target নেই (Staging ফাঁকা নয়, history আলাদা)।
- Phase 05/06 drift; see the SELECT-only owner precheck and reconciliation gate.

## 14. মালিক/প্রাপ্তবয়স্ক administrator-এর করণীয় (ক্রমানুসারে)
1. PR #96 রিভিউ করে merge-এর সিদ্ধান্ত নিন (PR #95-এর সাথে `tests/content/security.test.mjs`-এ conflict হতে পারে)।
2. অফলাইনে age key বানান।
3. প্রাইভেট repository বানিয়ে GitHub UI-তে secrets দিন। chat-এ কখনো নয়।
4. প্রথম Production ব্যাকআপ অনুমোদন করে maintenance mode-এ চালান।
5. রিস্টোর target অনুমোদন দিন। বিনা খরচের উপায়: Staging pause করে নতুন free project (free plan-এ ২টি active project)। Paid হলে আগে স্পষ্ট অনুমোদন।
6. রিস্টোর করে আসল RPO/RTO লিখুন, তারপর schedule চালু করুন।
7. Phase 05/06 drift আলাদা কাজ হিসেবে ঠিক করুন।
8. Leaked password protection চালু করা যায় কিনা দেখুন (plan অনুযায়ী); repository private করার কথা বিবেচনা করুন।

## 15. Runbook
`docs/recovery/RUNBOOK.md`; workflow template `docs/recovery/private-backup-workflow.yml`।
