-- =============================================================================
-- AL Task - Phase 02 / Migration 10 of 10
-- Reporting structures: derived network service counts and an admin analytics
-- summary. No data is stored here; everything is computed from the
-- transactional tables, so there is nothing to drift out of sync.
-- =============================================================================

-- Service counts are DERIVED from enabled services (never hardcoded).
-- security_invoker = true: the view runs with the caller's rights, so the
-- RLS of `networks` and `services` decides what each user sees (users only
-- see enabled networks and enabled services; admins see everything).
create view public.network_catalog
with (security_invoker = true)
as
select n.id,
       n.name,
       n.slug,
       n.logo_url,
       n.sort_order,
       n.is_enabled,
       (select count(*) from public.services s where s.network_id = n.id and s.is_enabled) as active_service_count
  from public.networks n;

comment on view public.network_catalog is
  'Networks with a DERIVED count of enabled services. security_invoker: respects RLS of networks/services.';

revoke all on public.network_catalog from public, anon, authenticated;
grant select on public.network_catalog to authenticated;
grant select on public.network_catalog to service_role;

-- Admin dashboard / analytics numbers (Admin sections 1 and 19).
-- Revenue attribution rule (documented assumption A-14): platform commission is
-- recognised for PAID submissions only, using the commission snapshot of the
-- campaign. Slots consumed by rejected submissions are reported separately and
-- are NOT assigned to anyone.
create or replace function public.admin_analytics_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('analytics.view');
begin
  return jsonb_build_object(
    'generated_at', now(),
    'users', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'by_status', coalesce((select jsonb_object_agg(s.account_status, s.n)
                               from (select account_status, count(*) n from public.profiles group by 1) s), '{}'::jsonb)
    ),
    'campaigns', jsonb_build_object(
      'by_status', coalesce((select jsonb_object_agg(s.status, s.n)
                               from (select status, count(*) n from public.campaigns group by 1) s), '{}'::jsonb),
      'total_charged', coalesce((select sum(budget_total) from public.campaigns), 0),
      'unspent_closed_total', coalesce((select sum(unspent_amount_at_close) from public.campaigns
                                         where status in ('cancelled', 'removed_multiple_reports')), 0)
    ),
    'submissions', jsonb_build_object(
      'by_status', coalesce((select jsonb_object_agg(s.status, s.n)
                               from (select status, count(*) n from public.task_submissions group by 1) s), '{}'::jsonb),
      'rewards_paid', coalesce((select sum(reward_amount) from public.task_submissions where status = 'paid'), 0),
      'platform_commission_on_paid', coalesce((
        select sum(c.platform_commission_snapshot / 1000)
          from public.task_submissions t
          join public.campaigns c on c.id = t.campaign_id
         where t.status = 'paid'), 0),
      'rejected_slot_value', coalesce((
        select sum(c.advertiser_price_snapshot / 1000)
          from public.task_submissions t
          join public.campaigns c on c.id = t.campaign_id
         where t.status = 'rejected'), 0)
    ),
    'deposits', jsonb_build_object(
      'pending_count', (select count(*) from public.deposit_requests where status = 'pending'),
      'approved_total_usd', coalesce((select sum(amount_usd) from public.deposit_requests where status = 'approved'), 0)
    ),
    'withdrawals', jsonb_build_object(
      'pending_count', (select count(*) from public.withdrawal_requests where status = 'pending'),
      'completed_gross_usd', coalesce((select sum(amount_gross) from public.withdrawal_requests where status = 'completed'), 0),
      'completed_net_usd', coalesce((select sum(net_amount) from public.withdrawal_requests where status = 'completed'), 0),
      'rejection_penalties_usd', coalesce((select sum(rejection_penalty) from public.withdrawal_requests where status = 'rejected'), 0)
    ),
    'wallets', jsonb_build_object(
      'available_total', coalesce((select sum(available_balance) from public.wallets), 0),
      'reserved_total', coalesce((select sum(reserved_balance) from public.wallets), 0)
    ),
    'open_issue_reports', (select count(*) from public.task_issue_reports where review_status = 'open'),
    'open_support_tickets', (select count(*) from public.support_tickets where status <> 'closed')
  );
end;
$$;

comment on function public.admin_analytics_summary() is
  'RPC (admin: analytics.view): aggregate counts and sums computed live from transactional tables.';

revoke all on function public.admin_analytics_summary() from public, anon, authenticated;
grant execute on function public.admin_analytics_summary() to authenticated;
