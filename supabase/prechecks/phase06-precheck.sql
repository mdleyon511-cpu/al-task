-- =============================================================================
-- AL Task Phase 06 - READ-ONLY precheck. Run in the Supabase SQL editor BEFORE applying the Phase 06 migrations.
-- It changes nothing. Expected result for every check marked "expect 0": zero rows / zero count.
-- =============================================================================
-- 1. Phase 02..05 must be applied (expect the three tables and the Phase 05 events table)
select 'missing_table' as problem, t as name from unnest(array['campaigns','task_reservations','task_submissions','task_issue_reports','wallets','wallet_transactions',
  'network_account_verification_requests','network_account_verification_attempts','network_account_evidence','network_account_events','pro_campaign_details']) t
 where to_regclass('public.' || t) is null;

-- 2. Phase 06 objects must NOT exist yet (expect 0 rows)
select 'already_exists' as problem, t as name from unnest(array['network_account_screenshots','campaign_events','pro_campaign_requests']) t
 where to_regclass('public.' || t) is not null;

-- 3. Duplicate verification code hashes would make the new UNIQUE index fail (expect 0 rows)
select code_hash, count(*) from public.network_account_verification_requests group by 1 having count(*) > 1;

-- 4. Canonical identifier migration (20261124120100): live collisions after percent-decoding (expect 0 rows).
--    Uses the CURRENT (Phase 02) normalizer on the stored value as a conservative approximation: it decodes %XX by hand.
with decoded as (
  select id, network_id, status, normalized_identifier,
         convert_from(decode(regexp_replace(replace(normalized_identifier, '%', '\x'), '\\x([0-9a-f]{2})', '\1', 'g'), 'escape'), 'UTF8') as maybe
    from public.user_network_accounts where normalized_identifier ~ '%[0-9a-f]{2}')
select 'rows_with_percent_escapes' as problem, id, network_id, status, normalized_identifier from decoded;
-- If the query above returns rows, run the dry-run query from the header of 20261124120100 and resolve duplicates by hand.

-- 5. Spec check: the existing Production state must be untouched by the migrations (informational)
select (select count(*) from public.networks) as networks, (select count(*) from public.networks where is_enabled) as enabled_networks,
       (select count(*) from public.user_network_accounts) as accounts, (select count(*) from public.user_network_accounts where status = 'pending') as pending_accounts;

-- 6. Campaign column privileges: BEFORE the migration authenticated can read worker_reward_snapshot (informational)
select has_column_privilege('authenticated', 'public.campaigns', 'worker_reward_snapshot', 'select') as advertiser_can_read_worker_reward_before;

-- 7. Existing client code that selects "*" from public.campaigns will fail after the migration (column privacy). Search the code base first.
