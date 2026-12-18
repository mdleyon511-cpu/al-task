-- Phase 09 INITIAL CONTENT (optional seed) - run by hand, once, on a database where the Phase 09 migration is already applied.
-- Creates Help Center categories, published guides and FAQ entries, and ONE DRAFT rule set. It publishes NO rule, creates NO announcement,
-- NO notification, NO user and NO admin. Safe to run twice: existing slugs are skipped. Review every text before you run it.
-- Guide text only states behaviour that exists in the platform at Phase 08. Prices are the catalog prices at the time of writing; the Create Campaign
-- page always shows the current price. If a price or limit changes in the catalog, edit the matching guide in /admin/guides (a new version, with history).
-- The rule set is a DRAFT for the owner to edit in /admin/al-task-rules and publish; nothing becomes binding until an authorised admin publishes it.
begin;

insert into public.guide_categories (name, slug, description, sort_order, is_published) values
  ('Getting Started', 'getting-started', 'Start here: what AL Task is and how to begin.', 10, true),
  ('Worker Guide', 'worker', 'Everything a Worker needs: tasks, proofs and earnings.', 20, true),
  ('Advertiser Guide', 'advertiser', 'Creating and managing campaigns as an Advertiser.', 30, true),
  ('Accounts & Verification', 'accounts-verification', 'Linking social accounts and verifying that you own them.', 40, true),
  ('Wallet', 'wallet', 'Adding funds, withdrawing and how balances work.', 50, true),
  ('FAQ', 'faq', 'Short answers to common questions.', 60, true)
on conflict (slug) do nothing;

create function pg_temp.seed_guide(p_slug text, p_cat text, p_title text, p_summary text, p_kind text, p_aud text, p_sort integer, p_content text)
returns void language plpgsql as $f$
declare v_id uuid; v_ver uuid;
begin
  if exists (select 1 from public.guides where slug = p_slug) then return; end if;
  insert into public.guides (category_id, title, slug, summary, kind, audience, content, sort_order, is_published, published_at, status, current_version, last_published_at)
    select c.id, p_title, p_slug, p_summary, p_kind, p_aud::public.announcement_audience, p_content, p_sort, true, now(), 'published', 1, now()
      from public.guide_categories c where c.slug = p_cat
    returning id into v_id;
  if v_id is null then raise exception 'seed category % not found', p_cat; end if;
  insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, change_note, published_at)
    select g.id, 1, 'published', g.title, g.summary, g.content, g.category_id, g.kind, g.audience, 'Initial content', now() from public.guides g where g.id = v_id
    returning id into v_ver;
  update public.guides set published_version_id = v_ver where id = v_id;
end $f$;

select pg_temp.seed_guide('getting-started', 'getting-started', 'Getting started with AL Task', 'What AL Task is, the two modes, and the first steps to take after you register.', 'guide', 'all', 10, $md$## What AL Task is

AL Task connects **Advertisers**, who pay for social-media actions on their own pages, with **Workers**, who complete those actions and earn rewards.

## First steps

1. Confirm your email address and complete your profile.
2. Choose how you want to use AL Task. You can work as a **Worker**, as an **Advertiser**, or both; the Worker and Advertiser areas are separate.
3. Workers: link and verify at least one social account. See the [Account Linking guide](/account/help/guides/account-linking-guide) and the [Verification guide](/account/help/guides/verification-guide).
4. Advertisers: add funds to your wallet, then create a campaign. See the [Advertiser guide](/account/help/guides/advertiser-guide).

## Keep your account safe

- AL Task never asks for your social-media **password**, a one-time code, a recovery code or a browser cookie. Never share them with anyone.
- Read the [AL Task Rules](/account/rules) and acknowledge each version when asked.
- Need an answer quickly? Open the [FAQ](/account/help/faq).$md$);
select pg_temp.seed_guide('worker-guide', 'worker', 'Worker guide', 'How a Worker finds tasks, completes them, and gets paid.', 'guide', 'worker', 10, $md$## The Worker path

1. **Link and verify a social account.** You only see tasks for networks where you have a verified account.
2. **Open Find Tasks.** If nothing matches your verified accounts you will see: *No task available at this time*. New tasks appear as Advertisers launch campaigns.
3. **Reserve a task.** Reserving is atomic: if another Worker takes the last slot first, you are told and nothing is held for you.
4. **Complete the action** on the network, then **submit a proof screenshot** (see the [Task Submission guide](/account/help/guides/task-submission-guide)).
5. **Wait for the review.** An approved submission credits the reward to your wallet once.

## Good to know

- You can submit **one** proof per task.
- You may cancel a reservation you have not submitted; cancelling has no penalty.
- A rejected submission does **not** return the slot to other Workers.
- If a task is broken, misleading or not what it claims, use the report option. A task is removed once 10 different Workers have reported it.
- Your **Approval Rate** is Approved submissions divided by Total submitted.

Withdrawals are described in [Wallet information](/account/help/guides/wallet-information).$md$);
select pg_temp.seed_guide('advertiser-guide', 'advertiser', 'Advertiser guide', 'How an Advertiser funds the wallet, launches a campaign and what to expect afterwards.', 'guide', 'advertiser', 10, $md$## The Advertiser path

1. **Add funds** to your wallet. See [Wallet information](/account/help/guides/wallet-information).
2. **Create a campaign.** Choose the network first (the networks appear in a fixed order), then the service, then the quantity and the target link.
3. **Review and launch.** The full price is charged to your wallet when the campaign is launched.
4. **Follow the results** on your campaign page as Workers complete actions.

## Rules of the road

- A campaign can request at most **10,000** units.
- A launched campaign **cannot be edited**. Check the link and the quantity carefully before you launch.
- **Cancelling is final and non-refundable.**

See the [Campaign guide](/account/help/guides/campaign-guide) for pricing and Pro campaigns.$md$);
select pg_temp.seed_guide('account-linking-guide', 'accounts-verification', 'Account linking guide', 'How to add a social account and what each network expects for the username and link.', 'guide', 'worker', 10, $md$## Why link accounts

Workers can only receive tasks for networks where they have a **verified** account. Linking is the first step; verifying is the second.

## Adding an account

1. Open **Add Account** and choose the network.
2. Enter your **username** and the **profile link** in the format shown for that network. The page shows the format for each of the 20 supported networks.
3. Your profile must be **public**, have a **profile photo**, and show at least the minimum number of **public posts** displayed on the Add Account page (3 by default).
4. You can link **one account per network**.

## Please note

- A profile link on its own is **not proof** that the account is yours. That is why verification exists.
- Some networks' username rules are confirmed and some are only partly confirmed; the page tells you when a rule is not fully verified. If your username is rejected, check it for typos first.
- AL Task never asks for your password, a one-time code, a recovery code or a cookie.

Next: [Verification guide](/account/help/guides/verification-guide).$md$);
select pg_temp.seed_guide('verification-guide', 'accounts-verification', 'Verification guide', 'How to prove you own a linked account with a one-time code and a screenshot.', 'guide', 'worker', 20, $md$## How verification works

1. AL Task shows you a one-time code that looks like `AL-XXXX-XXXX-XXXX-XXXX`. **It is shown only once** and is stored only in hashed form, so write it down before you leave the page.
2. Put the code in your public **bio** (or the equivalent profile text) on the network.
3. Take a **screenshot** of your profile showing the code and upload it. Accepted formats: PNG, JPEG or WebP, up to **5 MB**, between 200 and 8,000 pixels on each side.
4. AL Task checks the screenshot. Text recognition (OCR) is only a **hint**, never the final word.

## What happens next

- Some networks can be accepted automatically; for others an **Admin reviews** the screenshot. Which networks are automatic is shown on the verification page and can change.
- If an automatic check fails you can try again. After **3 automatic attempts** the request goes to **manual review** by an Admin.
- You can remove the code from your bio once the account shows as verified.

## Tips

- Show the whole profile area, not a cropped corner.
- Do not edit the screenshot. An altered screenshot is rejected.
- Never share the code with someone else.$md$);
select pg_temp.seed_guide('task-submission-guide', 'worker', 'Task submission guide', 'How to submit proof for a task, what happens after, and what counts as a good screenshot.', 'guide', 'worker', 20, $md$## Submitting proof

1. Complete the task action with your **verified** account.
2. Open the task in **My Tasks** and choose **Submit proof**.
3. Upload one screenshot (PNG, JPEG or WebP, up to **5 MB**) that clearly shows the action was done.
4. Send it. You can submit **one proof per task**.

## After you submit

- The submission goes to review. You will get a notification when it is decided.
- **Approved:** the reward is credited to your wallet **once**.
- **Rejected:** no reward is paid and the slot is **not** returned to other Workers.
- You can **cancel** a reservation before submitting; there is no penalty.

## A good proof

- Shows the account name and the completed action.
- Is the original, unedited screenshot.
- Is readable at normal size.

See also the [Worker guide](/account/help/guides/worker-guide).$md$);
select pg_temp.seed_guide('campaign-guide', 'advertiser', 'Campaign guide', 'Campaign limits, prices per 1,000 actions, and how Pro campaigns differ.', 'guide', 'advertiser', 20, $md$## Creating a campaign

Choose the **network** first, then the **service**, enter the **quantity** (at most **10,000**) and the **target link**. The full price is charged when you launch, a launched campaign cannot be edited, and cancelling is final and non-refundable.

## Prices per 1,000 actions

The Create Campaign page always shows the **current** price before you launch. At the time this guide was written:

| Service | Advertiser pays | Worker earns |
|---|---|---|
| Like | $4 | $2 |
| Comment | $7 | $4 |
| X Reply | $7 | $4 |
| Bluesky Reply | $7 | $4 |
| Telegram Join | $7 | $4 |
| VK Add Friend | $7 | $4 |
| Share only | $13 | $6 |
| X Retweet | $13 | $8 |
| GitHub Star | $4 | $2 |
| GitHub Fork | $4 | $2 |
| Start Bot | $5 | $3 |

## Pro campaigns

Pro campaigns cost **$5 per 100 accounts** and are **approved manually by an Admin** before they run. Pro categories: Instagram, TikTok, Facebook, Telegram, Threads and Android App Download.$md$);
select pg_temp.seed_guide('wallet-information', 'wallet', 'Wallet information', 'Adding funds, withdrawing, minimums and what happens when a request is rejected.', 'guide', 'all', 10, $md$## Adding funds

- You can add between **$5** and **$500** per request.
- Payment methods (USDT on BEP20, TRX, USDT on TRC20) are **enabled by an Admin**. If a method shows *not available yet*, it has not been enabled.
- After you send the payment, enter the **transaction hash**. Your wallet is credited **only after an Admin verifies the payment on the blockchain**. It is not instant.

## Withdrawing

- Minimum withdrawal: **$3** on BEP20 and **$5** on TRC20.
- Withdrawals are paid out **manually** by an Admin.
- AL Task charges **$0** platform fee. The **network fee is deducted** from the amount you receive.
- If a withdrawal request is **rejected**, the amount is returned to your wallet **minus a $1 penalty**.

## Good to know

- Always double-check the address and the network before you submit.
- Your wallet history lists every credit and debit.$md$);
select pg_temp.seed_guide('faq-why-no-tasks', 'faq', 'Why do I see no tasks?', '', 'faq', 'worker', 108, $md$You only see tasks for networks where you have a **verified** account, and only while Advertisers have open campaigns. If there is nothing for you the page says *No task available at this time*. Verify another account or check back later. See the [Worker guide](/account/help/guides/worker-guide).$md$);
select pg_temp.seed_guide('faq-asks-password', 'faq', 'Will AL Task ask for my social-media password?', '', 'faq', 'all', 109, $md$**No.** AL Task never asks for a password, a one-time code, a recovery code or a cookie. Anyone who asks you for them is not AL Task.$md$);
select pg_temp.seed_guide('faq-verification-code', 'faq', 'Why do I need to put a code in my bio?', '', 'faq', 'worker', 110, $md$The code proves you control the account, because a link alone does not. See the [Verification guide](/account/help/guides/verification-guide).$md$);
select pg_temp.seed_guide('faq-verification-fails', 'faq', 'What if automatic verification fails?', '', 'faq', 'worker', 111, $md$You can retry. After **3 automatic attempts** the request goes to manual review by an Admin.$md$);
select pg_temp.seed_guide('faq-rejected-task', 'faq', 'My submission was rejected. Do I get the slot back?', '', 'faq', 'worker', 112, $md$No. A rejected submission does not return the slot to other Workers and no reward is paid. You can still cancel a reservation **before** you submit without any penalty.$md$);
select pg_temp.seed_guide('faq-edit-campaign', 'faq', 'Can I edit or cancel a launched campaign?', '', 'faq', 'advertiser', 113, $md$A launched campaign **cannot be edited**. Cancelling is **final and non-refundable**. Check everything before you launch. See the [Campaign guide](/account/help/guides/campaign-guide).$md$);
select pg_temp.seed_guide('faq-deposit-time', 'faq', 'When does my deposit appear in the wallet?', '', 'faq', 'all', 114, $md$After you submit the transaction hash and an **Admin verifies the payment on the blockchain**. It is not instant. See [Wallet information](/account/help/guides/wallet-information).$md$);
select pg_temp.seed_guide('faq-withdraw-fee', 'faq', 'Is there a withdrawal fee?', '', 'faq', 'all', 115, $md$AL Task charges **$0** platform fee. The network fee is deducted from the amount you receive. Minimums: $3 on BEP20, $5 on TRC20.$md$);
select pg_temp.seed_guide('faq-rules-ack', 'faq', 'Why am I asked to acknowledge the rules?', '', 'faq', 'all', 116, $md$When the AL Task Rules change, you are asked to read and acknowledge the **exact version**. Your acknowledgement is recorded for that version only. See [AL Task Rules](/account/rules).$md$);

-- The rule set and its first DRAFT version (never published by this seed).
insert into public.platform_rules (slug, title, is_active) values ('al-task-rules', 'AL Task Rules', true) on conflict (slug) do nothing;
insert into public.platform_rule_versions (rule_id, version_number, title, content, status, is_important, change_summary)
select r.id, 1, 'AL Task Rules', $md$# AL Task Rules (DRAFT for owner review)

These rules apply to every Worker and Advertiser.

## Your accounts

- Link only social accounts that you own and control.
- Never share your AL Task login, and never ask anyone for theirs. AL Task never asks for your social-media password.
- Link at most one account per network.

## Tasks and proofs

- Complete tasks honestly with your verified account and submit your own, unedited proof.
- Submit one proof per task. A rejected submission does not return the slot to other Workers.
- Report tasks that are broken or misleading.

## Campaigns

- Advertise only links you are allowed to promote. A launched campaign cannot be edited and cancelling it is final.

## Wallet

- Payments are credited only after an Admin verifies them. Withdrawals are paid manually.

## Enforcement

- Accounts that break these rules can be restricted. This draft must be reviewed and completed by the AL Task owner before it is published.$md$, 'draft', false, ''
  from public.platform_rules r
 where r.slug = 'al-task-rules' and not exists (select 1 from public.platform_rule_versions v where v.rule_id = r.id);

commit;
