-- =============================================================================
-- Rollback of 20261124120000_phase06_tasks_campaigns_admin.sql  (+ 20261124120200 storage policies)
-- Apply the canonical-identifier rollback (20261124120100_..._rollback.sql) FIRST if it was applied.
-- Never run against Production without a backup. This file DOES NOT delete Storage buckets or files.
--
-- SAFETY GATE: three tables created by Phase 06 hold business evidence (screenshots log, campaign events,
-- Pro requests). If any of them has rows the rollback stops. Export them, then re-run with:
--     set phase06.allow_data_loss = 'yes';
-- Enum values added by Phase 06 (pro_campaign_category: instagram, tiktok, facebook, telegram, threads,
-- android_app_download; notification_type: campaign_status) CANNOT be removed in PostgreSQL and are left in place;
-- they are harmless.
-- =============================================================================
do $$
begin
  if coalesce(current_setting('phase06.allow_data_loss', true), '') <> 'yes' then
    if exists (select 1 from public.network_account_screenshots)
       or exists (select 1 from public.campaign_events)
       or exists (select 1 from public.pro_campaign_requests) then
      raise exception 'Phase 06 rollback stopped: evidence / event / Pro request rows exist. Export them, then run: set phase06.allow_data_loss = ''yes'';';
    end if;
  end if;
end $$;

-- storage policies (buckets and files are kept)
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists al_evidence_read_own on storage.objects;
    drop policy if exists al_evidence_read_admin on storage.objects;
    drop policy if exists al_proofs_read_own on storage.objects;
    drop policy if exists al_proofs_read_admin on storage.objects;
    drop policy if exists al_deposit_read_own on storage.objects;
    drop policy if exists al_deposit_read_admin on storage.objects;
  end if;
end $$;

-- functions
drop function if exists public.consume_rate_limit(text, integer, integer);
drop function if exists public.issue_verification_code(uuid, text, timestamptz);
drop function if exists public.escalate_verification_to_manual_review(uuid, text);
drop function if exists public.is_screenshot_duplicate(text);
drop function if exists public.record_network_account_screenshot(uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer);
drop function if exists public.expire_verification_requests();
drop function if exists public.get_my_verification_state(uuid);
drop function if exists public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text);
drop function if exists public.admin_list_verification_queue(text, text, integer, integer);
drop function if exists public.admin_list_verification_screenshots(uuid);
drop function if exists public.get_my_campaign_stats(uuid);
drop function if exists public.admin_list_campaigns(text, text, text, integer, integer);
drop function if exists public.admin_get_campaign(uuid);
drop function if exists public.search_available_tasks(text, text, text, integer, integer);
drop function if exists public.get_task_details(uuid);
drop function if exists public.cancel_task_reservation(uuid);
drop function if exists public.get_my_worker_stats();
drop function if exists public.admin_get_worker_stats(uuid);
drop function if exists public.admin_review_queue_submission(uuid, boolean, text);
drop function if exists public.admin_list_submissions(text, integer, integer);
drop function if exists public.admin_list_task_reports(text, integer, integer);
drop function if exists public.admin_resolve_task_report(uuid, public.report_review_status, text);
drop function if exists public.admin_dashboard_stats();
drop function if exists public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid);
drop function if exists public.admin_review_pro_campaign_request(uuid, boolean, text);
drop function if exists private.available_tasks_for(uuid);
drop function if exists private.worker_stats(uuid);

-- campaigns: restore the Phase 02 table-level SELECT and remove the event triggers
drop trigger if exists campaigns_record_event_ins on public.campaigns;
drop trigger if exists campaigns_record_event_upd on public.campaigns;
drop function if exists private.record_campaign_event();
revoke select on table public.campaigns from public, anon, authenticated, service_role;
revoke select (charge_transaction_id, unspent_amount_at_close, worker_reward_snapshot, platform_commission_snapshot)
  on public.campaigns from authenticated;
grant select (id, campaign_code, advertiser_id, service_id, instruction_template_id, instructions_version, campaign_type, review_mode, target_url, quantity_total, submitted_count, budget_total, advertiser_price_snapshot, instructions_snapshot, status, created_at, launched_at, completed_at, cancelled_at, removed_at, updated_at) on public.campaigns to authenticated;

-- tables (append-only triggers are dropped with the tables)
drop table if exists public.pro_campaign_requests;
drop table if exists public.campaign_events;
drop table if exists public.network_account_screenshots;
drop table if exists private.rate_limits;

-- unique code hash index
drop index if exists public.navr_code_hash_key;

-- permission code added by Phase 06 (only when nothing else references it)
delete from public.admin_role_permissions where permission_id in (select id from public.admin_permissions where code = 'pro_campaigns.review');
delete from public.admin_permissions where code = 'pro_campaigns.review';
