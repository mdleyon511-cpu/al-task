-- =============================================================================
-- AL Task - Phase 06 - REQUIRED services seed (explicit approved mappings ONLY). NOT run by any migration.
-- OWNER ACTION: review, then run once in the Supabase SQL editor. Idempotent and NEVER overwrites Admin changes:
--   * a service that already exists (same network + slug) is left exactly as it is;
--   * an instruction template is inserted only when the service has none.
-- Prices are per 1,000 units and come from the approved table; platform commission = advertiser - worker.
--   X Reply 7/4/3, Bluesky Reply 7/4/3, Telegram Join Channel 7/4/3, VK Add Friend 7/4/3,
--   X/Twitter Retweet 13/8/5, GitHub Star 4/2/2, GitHub Fork 4/2/2.
-- Like, Comment, Share only and Start Bot are approved PRICES but the spec does not list WHICH networks offer them:
-- see phase06_optional_services_PROPOSED.sql (OWNER DECISION).
-- =============================================================================
with v(net, name, slug, category, adv, wrk, instr_title, instr) as (values
  ('x-twitter', 'X Reply',               'reply',        'reply',   7, 4, 'Reply on X',
   E'1. Open the post link.\n2. Write an original, relevant reply (no spam, no links, no copied text).\n3. Take a screenshot that shows the post, your reply and your username.\n4. Submit the screenshot as proof.'),
  ('bluesky',   'Bluesky Reply',         'reply',        'reply',   7, 4, 'Reply on Bluesky',
   E'1. Open the post link.\n2. Write an original, relevant reply.\n3. Take a screenshot that shows the post, your reply and your handle.\n4. Submit the screenshot as proof.'),
  ('telegram',  'Telegram Join Channel', 'join-channel', 'join',    7, 4, 'Join the channel',
   E'1. Open the channel link and join the channel.\n2. Take a screenshot that shows the channel and the Joined / Leave state with your account visible.\n3. Submit the screenshot as proof. Do not leave the channel afterwards.'),
  ('vk',        'VK Add Friend',         'add-friend',   'friend',  7, 4, 'Send a friend request',
   E'1. Open the profile link.\n2. Send a friend request.\n3. Take a screenshot that shows the profile and the request status.\n4. Submit the screenshot as proof.'),
  ('x-twitter', 'X/Twitter Retweet',     'retweet',      'retweet', 13, 8, 'Retweet on X',
   E'1. Open the post link.\n2. Retweet (repost) the post. Quote posts do not count.\n3. Take a screenshot that shows the retweeted post on your profile with your username.\n4. Submit the screenshot as proof.'),
  ('github',    'GitHub Star',           'star',         'star',    4, 2, 'Star the repository',
   E'1. Open the repository link.\n2. Click Star.\n3. Take a screenshot that shows the repository with the Starred state and your account.\n4. Submit the screenshot as proof.'),
  ('github',    'GitHub Fork',           'fork',         'fork',    4, 2, 'Fork the repository',
   E'1. Open the repository link.\n2. Click Fork and create the fork under your account.\n3. Take a screenshot that shows your fork (forked from ...) and your username.\n4. Submit the screenshot as proof.')
), ins as (
  insert into public.services (network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000)
  select n.id, v.name, v.slug, v.category, v.adv, v.wrk, v.adv - v.wrk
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
