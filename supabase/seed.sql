-- =============================================================================
-- AL Task - Phase 02 - seed data
-- Only the Network catalogue (20 networks, in the approved order).
--
-- NOT seeded on purpose: users, admin accounts (no default Super Admin),
-- services or prices, payment addresses, transactions, balances.
--
-- Idempotent: re-running never overwrites edits an admin made later.
-- `supabase db reset` runs this file automatically. `supabase db push` does
-- NOT run seed files, so the hosted database needs this loaded once (decision
-- for a later, approved deployment step - see docs/phase-02-report.md).
-- =============================================================================

insert into public.networks (name, slug, sort_order, min_public_posts) values
  ('Instagram',   'instagram', 1, 3),
  ('YouTube',     'youtube', 2, 3),
  ('Threads',     'threads', 3, 3),
  ('X (Twitter)', 'x-twitter', 4, 3),
  ('LinkedIn',    'linkedin', 5, 3),
  ('GitHub',      'github', 6, 3),
  ('TikTok',      'tiktok', 7, 3),
  ('Telegram',    'telegram', 8, 0),
  ('Reddit',      'reddit', 9, 3),
  ('SoundCloud',  'soundcloud', 10, 3),
  ('Discord',     'discord', 11, 0),
  ('Quora',       'quora', 12, 3),
  ('Spotify',     'spotify', 13, 0),
  ('Facebook',    'facebook', 14, 3),
  ('Snapchat',    'snapchat', 15, 3),
  ('Pinterest',   'pinterest', 16, 3),
  ('Likee',       'likee', 17, 3),
  ('VK',          'vk', 18, 3),
  ('Bluesky',     'bluesky', 19, 3),
  ('MAX',         'max', 20, 0)
on conflict (slug) do nothing;

-- Network-specific exception to the "at least 3 public posts" verification rule
-- (min_public_posts = 0): Discord, Telegram, MAX (messengers: a personal account has no
-- public post feed) and Spotify (a profile shows playlists / followers, not posts).
-- These four are a PROPOSED default for the owner to confirm; Admin (networks.manage)
-- can change any network's value later. Every other network requires 3.
