-- =============================================================================
-- AL Task - Phase 06 - OPTIONAL services seed - PROPOSED ONLY. NOT run by any migration. OWNER DECISION REQUIRED.
-- The approved price table lists Like (4/2/2), Comment (7/4/3), Share only (13/6/7) and Start Bot (5/3/2), but the specification does
-- not say WHICH networks offer them. These rows are a PROPOSAL for you to edit. Every row is inserted DISABLED (is_enabled = false):
-- nothing becomes visible to advertisers or workers until an Admin enables it in Service Management after review.
-- Delete the rows you do not want BEFORE running. Idempotent: an existing (network, slug) service is never touched, and a template is
-- only added when a service has none. Share only is NOT Retweet/Repost (X Retweet is 13/8/5 in the required seed).
-- Prices per 1,000: adv / worker pool; AL Task = adv - worker (the database also enforces advertiser = worker + commission).
-- =============================================================================
with v(net, name, slug, category, adv, wrk, instr_title, instr) as (values
  ('instagram', 'Instagram Like',    'like',    'like',    4, 2, 'Like the post',    E'1. Open the link.\n2. Like it.\n3. Take a screenshot that shows the liked state and your username.\n4. Submit the screenshot as proof.'),
  ('instagram', 'Instagram Comment', 'comment', 'comment', 7, 4, 'Comment on the post', E'1. Open the link.\n2. Write an original, relevant comment (no spam, no links).\n3. Take a screenshot that shows your comment and username.\n4. Submit the screenshot as proof.'),
  ('youtube',   'YouTube Like',      'like',    'like',    4, 2, 'Like the video',   E'1. Open the video link.\n2. Like the video.\n3. Take a screenshot that shows the liked state and your account.\n4. Submit the screenshot as proof.'),
  ('youtube',   'YouTube Comment',   'comment', 'comment', 7, 4, 'Comment on the video', E'1. Open the video link.\n2. Write an original, relevant comment.\n3. Take a screenshot that shows your comment and account.\n4. Submit the screenshot as proof.'),
  ('tiktok',    'TikTok Like',       'like',    'like',    4, 2, 'Like the video',   E'1. Open the link.\n2. Like the video.\n3. Take a screenshot that shows the liked state and your username.\n4. Submit the screenshot as proof.'),
  ('tiktok',    'TikTok Comment',    'comment', 'comment', 7, 4, 'Comment on the video', E'1. Open the link.\n2. Write an original, relevant comment.\n3. Take a screenshot that shows your comment and username.\n4. Submit the screenshot as proof.'),
  ('facebook',  'Facebook Like',     'like',    'like',    4, 2, 'Like the post',    E'1. Open the link.\n2. Like it.\n3. Take a screenshot that shows the liked state and your name.\n4. Submit the screenshot as proof.'),
  ('facebook',  'Facebook Share',    'share',   'share',  13, 6, 'Share the post',   E'1. Open the link.\n2. Share it to your own profile.\n3. Take a screenshot that shows the shared post on your profile.\n4. Submit the screenshot as proof.'),
  ('telegram',  'Telegram Start Bot','start-bot','start_bot', 5, 3, 'Start the bot', E'1. Open the bot link.\n2. Press Start.\n3. Take a screenshot that shows the bot chat after Start.\n4. Submit the screenshot as proof.')
), ins as (
  insert into public.services (network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000, is_enabled)
  select n.id, v.name, v.slug, v.category, v.adv, v.wrk, v.adv - v.wrk, false
    from v join public.networks n on n.slug = v.net
  on conflict (network_id, service_slug) do nothing
  returning id
)
insert into public.service_instruction_templates (service_id, title, instructions, version, is_active)
select s.id, v.instr_title, v.instr, 1, true
  from v
  join public.networks n on n.slug = v.net
  join public.services s on s.network_id = n.id and s.service_slug = v.slug
 where not exists (select 1 from public.service_instruction_templates t where t.service_id = s.id);
