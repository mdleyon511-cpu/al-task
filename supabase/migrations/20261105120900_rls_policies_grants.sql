-- =============================================================================
-- AL Task - Phase 02 / Migration 9 of 10
-- Row Level Security, explicit grants and policies.
--
-- Principles
--   * RLS is enabled on EVERY table in `public` (an exposed schema).
--   * RLS is never relied on alone: privileges are first REVOKEd from every
--     API role, then GRANTed explicitly and as narrowly as possible
--     (column-level where it matters).
--   * `anon` receives NOTHING in Phase 02.
--   * Every policy targets `authenticated` and identifies the caller with
--     (select auth.uid()); the sub-select form lets Postgres evaluate it once
--     per statement instead of once per row.
--   * Admin access is always a permission check, never a blanket "is admin".
--   * Money, role membership, campaign lifecycle, task review and every other
--     privileged state change has NO direct table write path: it goes through
--     the SECURITY DEFINER functions of migration 8.
-- Policy matrix: docs/rls-policy-matrix.md
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Start from zero privileges (also neutralises the permissive defaults a
--    local `supabase start` project applies to new objects).
-- -----------------------------------------------------------------------------
revoke all on all tables    in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on schema private from anon;

-- Objects created by later migrations must not be auto-exposed either.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
-- FUNCTIONS need a GLOBAL statement. PostgreSQL gives PUBLIC EXECUTE on every new function by
-- built-in default (there is no pg_default_acl row for it), and `ALTER DEFAULT PRIVILEGES IN SCHEMA
-- ... REVOKE ... FROM anon, authenticated` cannot remove that PUBLIC grant. Without IN SCHEMA the
-- statement changes the migration role's default for ALL schemas: new functions get EXECUTE for their
-- owner only. Every function exposed to an API role must therefore be granted explicitly.
-- (Applies to objects created by the role running the migrations, `postgres` on Supabase; defaults of
-- other roles such as supabase_admin are outside this migration's control.)
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on functions from public, anon, authenticated, service_role;
alter default privileges in schema private revoke all on functions from public, anon, authenticated, service_role;
-- The global revoke above would also strip PUBLIC EXECUTE from functions of extensions installed LATER
-- by this role (pgTAP, pgcrypto, ...). Supabase keeps extensions in schema `extensions` and relies on
-- PUBLIC EXECUTE there, so that schema alone keeps the PostgreSQL default. This never applies to the
-- application schemas `public` and `private`, which stay closed.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    execute 'alter default privileges in schema extensions grant execute on functions to public';
  end if;
end $$;

-- service_role = trusted server. It BYPASSES RLS, so RLS cannot protect anything from it and
-- table privileges are the only (plus trigger) line of defence. Least privilege:
--   * Supabase's default privileges give service_role ALL on every new table/function: remove
--     them for existing AND future objects, then grant back only what a server job needs.
--   * READ everything (reports, jobs, support tooling).
--   * WRITE directly only where no business function exists for a server job:
--       - network_account_verification_requests  INSERT (server creates the bio-code request)
--       - network_account_verification_attempts  INSERT (result of the automatic check; the
--         trigger does the bookkeeping and refuses 'matched' without trusted evidence)
--       - exchange_rate_quotes                   INSERT (immutable TRX/USD lock)
--   * Everything else (campaigns, reservations, submissions, reviews, wallets, ledger, deposits,
--     withdrawals, account status, roles, permissions, evidence) changes ONLY through
--     SECURITY DEFINER functions. service_role may execute just three of them (end of file).
--   * No TRUNCATE / DELETE / REFERENCES / TRIGGER anywhere.
-- Triggers (append-only, ledger guard, capacity, status machines) still apply to service_role.
revoke all on all tables    in schema public from service_role;
revoke all on all sequences in schema public from service_role;
revoke all on all functions in schema public from service_role;
alter default privileges in schema public revoke all on tables    from service_role;
alter default privileges in schema public revoke all on sequences from service_role;
alter default privileges in schema public revoke all on functions from service_role;

grant usage on schema public to service_role;
grant select on all tables in schema public to service_role;
grant insert (user_network_account_id, user_id, code_hash, expires_at)
  on public.network_account_verification_requests to service_role;
grant insert (request_id, screenshot_path, result, failure_reason)
  on public.network_account_verification_attempts to service_role;
grant insert on public.exchange_rate_quotes to service_role;
grant usage on schema private to service_role;   -- schema usage only; no private function is executable

-- Policies call a few private helpers, so `authenticated` needs schema usage
-- and EXECUTE on exactly those helpers. Nothing else in `private` is callable.
grant usage on schema private to authenticated;
grant execute on function private.is_admin()                        to authenticated;
grant execute on function private.has_admin_permission(text)        to authenticated;
grant execute on function private.has_any_admin_permission(text[]) to authenticated;
grant execute on function private.is_super_admin()                  to authenticated;
-- Column default used when a user opens a support ticket directly.
grant execute on function private.generate_code(text)               to authenticated;

-- -----------------------------------------------------------------------------
-- 1. Enable RLS on every table in public
-- -----------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. profiles / user_roles
-- -----------------------------------------------------------------------------
-- Profiles are created by the auth trigger; users complete them. Personal data
-- is readable only by the owner and by admins with users.view/advertisers.view.
-- account_status and the id are NOT updatable by users (column grants).
grant select on public.profiles to authenticated;
grant update (username, country, country_code, city, gender, postcode, primary_device,
              hobby, date_of_birth, occupation, preferred_language, avatar_url)
  on public.profiles to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_select_admin on public.profiles
  for select to authenticated
  using ((select private.has_any_admin_permission(array['users.view', 'advertisers.view'])));
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

grant select on public.user_roles to authenticated;
create policy user_roles_select_own on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_roles_select_admin on public.user_roles
  for select to authenticated
  using ((select private.has_any_admin_permission(array['users.view', 'advertisers.view'])));

-- -----------------------------------------------------------------------------
-- 3. Admin model
--    Membership (admin_user_roles) has no direct write path: only
--    admin_assign_role()/admin_revoke_role(). Editing which permissions a role
--    holds is restricted to Super Admin, so a delegated admin can never grant
--    themselves more power.
-- -----------------------------------------------------------------------------
grant select on public.admin_roles, public.admin_permissions,
                public.admin_role_permissions, public.admin_user_roles,
                public.admin_activity_logs to authenticated;
grant insert (code, name, description) on public.admin_roles to authenticated;
grant update (name, description)       on public.admin_roles to authenticated;
grant delete                           on public.admin_roles to authenticated;
grant insert (role_id, permission_id)  on public.admin_role_permissions to authenticated;
grant delete                           on public.admin_role_permissions to authenticated;

create policy admin_roles_select on public.admin_roles
  for select to authenticated using ((select private.is_admin()));
create policy admin_roles_insert on public.admin_roles
  for insert to authenticated with check ((select private.has_admin_permission('admin_security.manage')));
create policy admin_roles_update on public.admin_roles
  for update to authenticated
  using ((select private.has_admin_permission('admin_security.manage')))
  with check ((select private.has_admin_permission('admin_security.manage')));
create policy admin_roles_delete on public.admin_roles
  for delete to authenticated using ((select private.has_admin_permission('admin_security.manage')));

create policy admin_permissions_select on public.admin_permissions
  for select to authenticated using ((select private.is_admin()));

create policy admin_role_permissions_select on public.admin_role_permissions
  for select to authenticated using ((select private.is_admin()));
create policy admin_role_permissions_insert on public.admin_role_permissions
  for insert to authenticated with check ((select private.is_super_admin()));
create policy admin_role_permissions_delete on public.admin_role_permissions
  for delete to authenticated using ((select private.is_super_admin()));

create policy admin_user_roles_select_own on public.admin_user_roles
  for select to authenticated using (user_id = (select auth.uid()));
create policy admin_user_roles_select_admin on public.admin_user_roles
  for select to authenticated using ((select private.has_admin_permission('admin_security.view')));

create policy admin_activity_logs_select on public.admin_activity_logs
  for select to authenticated using ((select private.has_admin_permission('admin_security.view')));

-- -----------------------------------------------------------------------------
-- 4. Network & service catalogue (visibility follows is_enabled)
-- -----------------------------------------------------------------------------
grant select, insert, update on public.networks, public.services to authenticated;
-- Instruction templates are immutable revisions: the API can only READ them.
-- Revisions are written by public.admin_save_instruction_template() (services.manage).
-- created_by (an admin's user id) is deliberately not readable through the API.
grant select (id, service_id, title, instructions, version, is_active, created_at, updated_at)
  on public.service_instruction_templates to authenticated;

create policy networks_select on public.networks
  for select to authenticated
  using (is_enabled or (select private.has_any_admin_permission(array['networks.view', 'networks.manage'])));
create policy networks_insert on public.networks
  for insert to authenticated with check ((select private.has_admin_permission('networks.manage')));
create policy networks_update on public.networks
  for update to authenticated
  using ((select private.has_admin_permission('networks.manage')))
  with check ((select private.has_admin_permission('networks.manage')));

create policy services_select on public.services
  for select to authenticated
  using (
    (is_enabled and exists (select 1 from public.networks n where n.id = network_id and n.is_enabled))
    or (select private.has_any_admin_permission(array['services.view', 'services.manage', 'rewards.view', 'rewards.manage']))
  );
create policy services_insert on public.services
  for insert to authenticated with check ((select private.has_admin_permission('services.manage')));
create policy services_update on public.services
  for update to authenticated
  using ((select private.has_any_admin_permission(array['services.manage', 'rewards.manage'])))
  with check ((select private.has_any_admin_permission(array['services.manage', 'rewards.manage'])));

create policy sit_select on public.service_instruction_templates
  for select to authenticated
  using (
    (is_active and exists (select 1 from public.services s where s.id = service_id))  -- services RLS applies
    or (select private.has_any_admin_permission(array['services.view', 'services.manage']))
  );
-- No INSERT / UPDATE / DELETE policy and no such grant: see admin_save_instruction_template().

-- -----------------------------------------------------------------------------
-- 5. Network account verification
--    Writes only through RPC functions / service_role. The code hash is never
--    readable through the API (column-level SELECT grant omits code_hash).
-- -----------------------------------------------------------------------------
grant select on public.user_network_accounts, public.network_account_verification_attempts to authenticated;
grant select (id, user_network_account_id, user_id, expires_at, status, attempts_used,
              verified_by_method, screenshot_path, reviewed_by, reviewed_at, review_note,
              created_at, updated_at)
  on public.network_account_verification_requests to authenticated;

create policy una_select_own on public.user_network_accounts
  for select to authenticated using (user_id = (select auth.uid()));
create policy una_select_admin on public.user_network_accounts
  for select to authenticated using ((select private.has_admin_permission('verification.view')));

create policy navr_select_own on public.network_account_verification_requests
  for select to authenticated using (user_id = (select auth.uid()));
create policy navr_select_admin on public.network_account_verification_requests
  for select to authenticated using ((select private.has_admin_permission('verification.view')));

create policy navat_select_own on public.network_account_verification_attempts
  for select to authenticated using (user_id = (select auth.uid()));
create policy navat_select_admin on public.network_account_verification_attempts
  for select to authenticated using ((select private.has_admin_permission('verification.view')));

-- Evidence is readable by the owner (so the Worker can see what was found) and by admins;
-- there is NO write grant: rows are created only by record_network_account_evidence().
grant select on public.network_account_evidence to authenticated;
create policy nae_select_own on public.network_account_evidence
  for select to authenticated using (user_id = (select auth.uid()));
create policy nae_select_admin on public.network_account_evidence
  for select to authenticated using ((select private.has_admin_permission('verification.view')));

-- -----------------------------------------------------------------------------
-- 6. Wallet & payments — read-only for users. No direct credit/debit path.
-- -----------------------------------------------------------------------------
grant select on public.wallets, public.wallet_transactions, public.exchange_rate_quotes,
                public.deposit_requests, public.withdrawal_requests to authenticated;
grant select, insert, update on public.payment_methods to authenticated;

create policy wallets_select_own on public.wallets
  for select to authenticated using (user_id = (select auth.uid()));
create policy wallets_select_admin on public.wallets
  for select to authenticated using ((select private.has_admin_permission('wallets.view')));

create policy wt_select_own on public.wallet_transactions
  for select to authenticated using (user_id = (select auth.uid()));
create policy wt_select_admin on public.wallet_transactions
  for select to authenticated using ((select private.has_admin_permission('wallets.view')));

create policy pm_select on public.payment_methods
  for select to authenticated
  using (
    is_enabled or withdrawal_enabled
    or (select private.has_any_admin_permission(array['payment_methods.manage', 'deposits.view', 'withdrawals.view']))
  );
create policy pm_insert on public.payment_methods
  for insert to authenticated with check ((select private.has_admin_permission('payment_methods.manage')));
create policy pm_update on public.payment_methods
  for update to authenticated
  using ((select private.has_admin_permission('payment_methods.manage')))
  with check ((select private.has_admin_permission('payment_methods.manage')));

create policy erq_select_own on public.exchange_rate_quotes
  for select to authenticated using (user_id = (select auth.uid()));
create policy erq_select_admin on public.exchange_rate_quotes
  for select to authenticated using ((select private.has_admin_permission('deposits.view')));

create policy dr_select_own on public.deposit_requests
  for select to authenticated using (user_id = (select auth.uid()));
create policy dr_select_admin on public.deposit_requests
  for select to authenticated using ((select private.has_admin_permission('deposits.view')));

create policy wr_select_own on public.withdrawal_requests
  for select to authenticated using (user_id = (select auth.uid()));
create policy wr_select_admin on public.withdrawal_requests
  for select to authenticated using ((select private.has_admin_permission('withdrawals.view')));

-- -----------------------------------------------------------------------------
-- 7. Campaigns & tasks
--    Advertisers read only THEIR campaigns. Workers never read `campaigns`
--    directly (no advertiser id / budget exposure): they use
--    get_available_tasks() and get_my_tasks().
-- -----------------------------------------------------------------------------
grant select on public.campaigns, public.campaign_targeting, public.task_reservations,
                public.task_submissions, public.task_reviews to authenticated;
grant select on public.pro_campaign_details, public.task_issue_reports to authenticated;
grant update (category, title, description, proof_requirements, review_guidelines)
  on public.pro_campaign_details to authenticated;
grant update (review_status, reviewed_by, reviewed_at) on public.task_issue_reports to authenticated;

create policy campaigns_select_own on public.campaigns
  for select to authenticated using (advertiser_id = (select auth.uid()));
create policy campaigns_select_admin on public.campaigns
  for select to authenticated
  using ((select private.has_any_admin_permission(array['campaigns.view', 'pro_campaigns.view'])));

-- Visibility of dependent rows follows the parent's RLS.
create policy ct_select on public.campaign_targeting
  for select to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id));

create policy pcd_select on public.pro_campaign_details
  for select to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id));
create policy pcd_update on public.pro_campaign_details
  for update to authenticated
  using ((select private.has_admin_permission('pro_campaigns.manage')))
  with check ((select private.has_admin_permission('pro_campaigns.manage')));

create policy tr_select_own on public.task_reservations
  for select to authenticated using (worker_id = (select auth.uid()));
create policy tr_select_admin on public.task_reservations
  for select to authenticated
  using ((select private.has_any_admin_permission(array['task_reviews.view', 'campaigns.view'])));

create policy ts_select_own on public.task_submissions
  for select to authenticated using (worker_id = (select auth.uid()));
create policy ts_select_admin on public.task_submissions
  for select to authenticated using ((select private.has_admin_permission('task_reviews.view')));

create policy trv_select on public.task_reviews
  for select to authenticated
  using (exists (select 1 from public.task_submissions s where s.id = submission_id));

create policy tir_select_own on public.task_issue_reports
  for select to authenticated using (reporter_id = (select auth.uid()));
create policy tir_select_admin on public.task_issue_reports
  for select to authenticated using ((select private.has_admin_permission('task_reports.view')));
create policy tir_update_admin on public.task_issue_reports
  for update to authenticated
  using ((select private.has_admin_permission('task_reports.manage')))
  with check (
    (select private.has_admin_permission('task_reports.manage'))
    and (reviewed_by is null or reviewed_by = (select auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- 8. Support
-- -----------------------------------------------------------------------------
grant select on public.support_tickets, public.support_messages to authenticated;
grant insert (user_id, panel_role, subject) on public.support_tickets to authenticated;
grant update (status) on public.support_tickets to authenticated;
grant insert (ticket_id, sender_id, sender_type, body) on public.support_messages to authenticated;

create policy st_select_own on public.support_tickets
  for select to authenticated using (user_id = (select auth.uid()));
create policy st_select_admin on public.support_tickets
  for select to authenticated using ((select private.has_admin_permission('support.view')));
create policy st_insert_own on public.support_tickets
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = panel_role)
  );
-- Owners can only CLOSE their own open ticket; the guard trigger blocks reopening.
create policy st_close_own on public.support_tickets
  for update to authenticated
  using (user_id = (select auth.uid()) and status <> 'closed')
  with check (user_id = (select auth.uid()) and status = 'closed');
create policy st_update_admin on public.support_tickets
  for update to authenticated
  using ((select private.has_admin_permission('support.reply')))
  with check ((select private.has_admin_permission('support.reply')));

create policy sm_select_own on public.support_messages
  for select to authenticated
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid())));
create policy sm_select_admin on public.support_messages
  for select to authenticated using ((select private.has_admin_permission('support.view')));
create policy sm_insert_user on public.support_messages
  for insert to authenticated
  with check (
    sender_type = 'user' and sender_id = (select auth.uid())
    and exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid()))
  );
create policy sm_insert_admin on public.support_messages
  for insert to authenticated
  with check (
    sender_type = 'admin' and sender_id = (select auth.uid())
    and (select private.has_admin_permission('support.reply'))
  );

-- -----------------------------------------------------------------------------
-- 9. Notifications, announcements, guides, rules, settings, achievements
-- -----------------------------------------------------------------------------
grant select, insert on public.notifications to authenticated;
grant update (is_read, read_at) on public.notifications to authenticated;

create policy n_select_own on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy n_select_admin on public.notifications
  for select to authenticated
  using ((select private.has_any_admin_permission(array['notifications.view', 'notifications.manage'])));
create policy n_insert_admin on public.notifications
  for insert to authenticated with check ((select private.has_admin_permission('notifications.manage')));
create policy n_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.announcements to authenticated;
grant select on public.announcement_reads to authenticated;
grant insert (announcement_id, user_id) on public.announcement_reads to authenticated;

create policy a_select on public.announcements
  for select to authenticated
  using (
    (
      is_published and published_at <= now() and (expires_at is null or expires_at > now())
      and (audience = 'all' or exists (
        select 1 from public.user_roles ur
         where ur.user_id = (select auth.uid()) and ur.role::text = audience::text))
    )
    or (select private.has_any_admin_permission(array['announcements.view', 'announcements.manage']))
  );
create policy a_insert on public.announcements
  for insert to authenticated with check ((select private.has_admin_permission('announcements.manage')));
create policy a_update on public.announcements
  for update to authenticated
  using ((select private.has_admin_permission('announcements.manage')))
  with check ((select private.has_admin_permission('announcements.manage')));
create policy a_delete on public.announcements
  for delete to authenticated using ((select private.has_admin_permission('announcements.manage')));

create policy ar_select_own on public.announcement_reads
  for select to authenticated using (user_id = (select auth.uid()));
create policy ar_insert_own on public.announcement_reads
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.announcements a where a.id = announcement_id)  -- announcements RLS applies
  );

grant select, insert, update, delete on public.guide_categories, public.guides to authenticated;

create policy gc_select on public.guide_categories
  for select to authenticated
  using (is_published or (select private.has_any_admin_permission(array['guides.view', 'guides.manage'])));
create policy gc_insert on public.guide_categories
  for insert to authenticated with check ((select private.has_admin_permission('guides.manage')));
create policy gc_update on public.guide_categories
  for update to authenticated
  using ((select private.has_admin_permission('guides.manage')))
  with check ((select private.has_admin_permission('guides.manage')));
create policy gc_delete on public.guide_categories
  for delete to authenticated using ((select private.has_admin_permission('guides.manage')));

create policy g_select on public.guides
  for select to authenticated
  using (
    (
      is_published
      and exists (select 1 from public.guide_categories c where c.id = category_id)  -- category RLS applies
      and (audience = 'all' or exists (
        select 1 from public.user_roles ur
         where ur.user_id = (select auth.uid()) and ur.role::text = audience::text))
    )
    or (select private.has_any_admin_permission(array['guides.view', 'guides.manage']))
  );
create policy g_insert on public.guides
  for insert to authenticated with check ((select private.has_admin_permission('guides.manage')));
create policy g_update on public.guides
  for update to authenticated
  using ((select private.has_admin_permission('guides.manage')))
  with check ((select private.has_admin_permission('guides.manage')));
create policy g_delete on public.guides
  for delete to authenticated using ((select private.has_admin_permission('guides.manage')));

grant select, insert, update on public.platform_rules, public.platform_rule_versions to authenticated;

create policy pr_select on public.platform_rules
  for select to authenticated
  using (is_active or (select private.has_any_admin_permission(array['rules.view', 'rules.manage'])));
create policy pr_insert on public.platform_rules
  for insert to authenticated with check ((select private.has_admin_permission('rules.manage')));
create policy pr_update on public.platform_rules
  for update to authenticated
  using ((select private.has_admin_permission('rules.manage')))
  with check ((select private.has_admin_permission('rules.manage')));

-- Users see only the CURRENT published version of an active rule; admins see
-- the whole version history.
create policy prv_select on public.platform_rule_versions
  for select to authenticated
  using (
    exists (select 1 from public.platform_rules r
             where r.published_version_id = platform_rule_versions.id and r.is_active)
    or (select private.has_any_admin_permission(array['rules.view', 'rules.manage']))
  );
create policy prv_insert on public.platform_rule_versions
  for insert to authenticated with check ((select private.has_admin_permission('rules.manage')));
create policy prv_update on public.platform_rule_versions
  for update to authenticated
  using ((select private.has_admin_permission('rules.manage')))
  with check ((select private.has_admin_permission('rules.manage')));

grant select, insert, update, delete on public.site_settings to authenticated;
create policy ss_select on public.site_settings
  for select to authenticated
  using (is_public or (select private.has_any_admin_permission(array['settings.view', 'settings.manage'])));
create policy ss_insert on public.site_settings
  for insert to authenticated with check ((select private.has_admin_permission('settings.manage')));
create policy ss_update on public.site_settings
  for update to authenticated
  using ((select private.has_admin_permission('settings.manage')))
  with check ((select private.has_admin_permission('settings.manage')));
create policy ss_delete on public.site_settings
  for delete to authenticated using ((select private.has_admin_permission('settings.manage')));

grant select, insert, update on public.achievement_definitions to authenticated;
grant select on public.user_achievements to authenticated;

create policy ad_select on public.achievement_definitions
  for select to authenticated
  using (is_active or (select private.has_any_admin_permission(array['rewards.view', 'rewards.manage'])));
create policy ad_insert on public.achievement_definitions
  for insert to authenticated with check ((select private.has_admin_permission('rewards.manage')));
create policy ad_update on public.achievement_definitions
  for update to authenticated
  using ((select private.has_admin_permission('rewards.manage')))
  with check ((select private.has_admin_permission('rewards.manage')));

create policy ua_select_own on public.user_achievements
  for select to authenticated using (user_id = (select auth.uid()));
create policy ua_select_admin on public.user_achievements
  for select to authenticated using ((select private.has_admin_permission('users.view')));

-- -----------------------------------------------------------------------------
-- 10. EXECUTE privileges for the public RPC surface
--     (functions were revoked from everyone in step 0)
-- -----------------------------------------------------------------------------
-- Signed-in users (the function derives the actor from auth.uid()).
grant execute on function
  public.submit_network_account(uuid, text, text, boolean, boolean),
  public.unlink_network_account(uuid),
  public.launch_campaign(uuid, text, integer, text, text, public.gender_type, uuid),
  public.cancel_campaign(uuid),
  public.get_available_tasks(integer, integer),
  public.get_my_tasks(),
  public.reserve_task(uuid),
  public.submit_task(uuid, text, text),
  public.report_task_issue(uuid, public.task_issue_category, text),
  public.create_deposit_request(uuid, numeric, text, uuid, text, text),
  public.request_withdrawal(uuid, numeric, text, uuid)
  to authenticated;

-- Admin RPCs: callable by signed-in users, but each one starts with
-- private.require_admin_permission(...) and raises 42501 without the right.
grant execute on function
  public.admin_review_verification(uuid, boolean, text),
  public.admin_save_instruction_template(uuid, text, text),
  public.admin_cancel_campaign(uuid, text),
  public.admin_review_submission(uuid, boolean, text),
  public.admin_review_deposit(uuid, boolean, text),
  public.admin_complete_withdrawal(uuid, text),
  public.admin_reject_withdrawal(uuid, text),
  public.admin_adjust_wallet(uuid, numeric, text, text),
  public.admin_set_account_status(uuid, public.account_status, text),
  public.admin_assign_role(uuid, text),
  public.admin_revoke_role(uuid, text)
  to authenticated;

-- Trusted server (service_role) only.
grant execute on function
  public.release_expired_reservations(),
  public.complete_automatic_review(uuid, boolean, text, jsonb)
  to service_role;

-- Evidence for account verification: trusted server OR an Admin with verification.review
-- (the function itself rejects every other caller, including workers).
grant execute on function public.record_network_account_evidence(uuid, boolean, boolean, integer, text, text)
  to authenticated, service_role;
