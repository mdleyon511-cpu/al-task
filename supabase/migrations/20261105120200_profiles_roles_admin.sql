-- =============================================================================
-- AL Task - Phase 02 / Migration 2 of 10
-- Profiles, application roles (worker / advertiser) and the admin
-- role / permission model.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles : exactly one row per Supabase Auth user
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete restrict,
  username          text,
  country           text,
  country_code      text,
  city              text,
  gender            public.gender_type,
  postcode          text,
  primary_device    text,
  hobby             text,
  date_of_birth     date,
  occupation        text,
  preferred_language text not null default 'en',
  avatar_url        text,
  account_status    public.account_status not null default 'active',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint profiles_username_format
    check (username is null or username ~ '^[A-Za-z0-9_]{3,30}$'),
  constraint profiles_country_code_format
    check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  constraint profiles_date_of_birth_past
    check (date_of_birth is null or date_of_birth <= current_date),
  constraint profiles_language_format
    check (preferred_language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$')
);

-- Case-insensitive unique usernames (NULL until onboarding completes).
create unique index profiles_username_lower_key on public.profiles (lower(username)) where username is not null;
create index profiles_account_status_idx on public.profiles (account_status);
create index profiles_country_code_idx on public.profiles (country_code) where country_code is not null;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

comment on table public.profiles is 'One profile per auth user. Personal data: never publicly readable.';

-- -----------------------------------------------------------------------------
-- user_roles : application roles. One account may hold both.
-- Admin privileges are NOT stored here (see admin_user_roles).
-- -----------------------------------------------------------------------------
create table public.user_roles (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  role        public.app_role not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, role)
);

comment on table public.user_roles is 'Worker/advertiser panel access. Both are granted at signup; no direct user writes.';

-- -----------------------------------------------------------------------------
-- Admin model
-- -----------------------------------------------------------------------------
create table public.admin_roles (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,
  name         text not null,
  description  text,
  is_system    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint admin_roles_code_format check (code ~ '^[a-z][a-z0-9_]{2,40}$')
);

create trigger admin_roles_set_updated_at
  before update on public.admin_roles
  for each row execute function private.set_updated_at();

create table public.admin_permissions (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,
  section      text not null,
  description  text not null,
  created_at   timestamptz not null default now(),
  constraint admin_permissions_code_format check (code ~ '^[a-z_]+\.[a-z_]+$')
);

create index admin_permissions_section_idx on public.admin_permissions (section);

create table public.admin_role_permissions (
  role_id        uuid not null references public.admin_roles (id) on delete cascade,
  permission_id  uuid not null references public.admin_permissions (id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (role_id, permission_id)
);

create index admin_role_permissions_permission_idx on public.admin_role_permissions (permission_id);

create table public.admin_user_roles (
  user_id      uuid not null references public.profiles (id) on delete restrict,
  role_id      uuid not null references public.admin_roles (id) on delete restrict,
  assigned_by  uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (user_id, role_id)
);

create index admin_user_roles_role_idx on public.admin_user_roles (role_id);

comment on table public.admin_user_roles is 'Admin membership. Written ONLY by admin_assign_role()/admin_revoke_role() or by the database owner.';

-- System roles cannot be deleted.
create or replace function private.protect_system_admin_roles()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and old.is_system then
    raise exception 'System admin role "%" cannot be deleted', old.code using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' and old.is_system and (new.code <> old.code or new.is_system is distinct from old.is_system) then
    raise exception 'System admin role "%" cannot be renamed or demoted', old.code using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger admin_roles_protect_system
  before update or delete on public.admin_roles
  for each row execute function private.protect_system_admin_roles();

-- -----------------------------------------------------------------------------
-- Authorization helper functions (used by RLS policies and RPC functions)
-- SECURITY DEFINER so they can read admin tables regardless of the caller's
-- own privileges; they only ever answer questions about auth.uid().
-- -----------------------------------------------------------------------------
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_user_roles aur where aur.user_id = (select auth.uid())
  );
$$;

create or replace function private.has_admin_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.admin_roles ar on ar.id = aur.role_id
    where aur.user_id = (select auth.uid())
      and (
        ar.code = 'super_admin'
        or exists (
          select 1
          from public.admin_role_permissions arp
          join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id and ap.code = p_permission
        )
      )
  );
$$;

create or replace function private.has_any_admin_permission(p_permissions text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.admin_roles ar on ar.id = aur.role_id
    where aur.user_id = (select auth.uid())
      and (
        ar.code = 'super_admin'
        or exists (
          select 1
          from public.admin_role_permissions arp
          join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id and ap.code = any (p_permissions)
        )
      )
  );
$$;

create or replace function private.admin_role_codes(p_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(ar.code order by ar.code), '{}'::text[])
  from public.admin_user_roles aur
  join public.admin_roles ar on ar.id = aur.role_id
  where aur.user_id = p_user_id;
$$;

create or replace function private.is_account_active(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.account_status = 'active');
$$;

comment on function private.is_admin() is 'SECURITY DEFINER: true when auth.uid() holds any admin role. Reads admin_user_roles only.';
comment on function private.has_admin_permission(text) is 'SECURITY DEFINER: true when auth.uid() is super_admin or holds the permission through any admin role.';
comment on function private.has_any_admin_permission(text[]) is 'SECURITY DEFINER: like has_admin_permission, true when any listed permission is held.';
comment on function private.admin_role_codes(uuid) is 'SECURITY DEFINER: admin role codes of a user, for audit logging.';
comment on function private.is_account_active(uuid) is 'SECURITY DEFINER: true when the profile exists and account_status = active.';

-- -----------------------------------------------------------------------------
-- Reference data: predefined admin roles and the permission catalogue.
-- This is configuration, not user data. NO admin user is created here.
-- -----------------------------------------------------------------------------
insert into public.admin_roles (code, name, description, is_system) values
  ('super_admin',   'Super Admin',   'Full access to every admin section, including admin role management.', true),
  ('finance_admin', 'Finance Admin', 'Deposits, withdrawals, wallets and payment configuration.', true),
  ('support_admin', 'Support Admin', 'Support tickets, notifications and read-only user lookup.', true),
  ('moderator',     'Moderator',     'Account verification, task review, task reports and campaign moderation.', true);

insert into public.admin_permissions (code, section, description) values
  ('dashboard.view',          'dashboard',            'View the admin dashboard'),
  ('users.view',              'user_management',      'View users and profiles'),
  ('users.manage',            'user_management',      'Change user account status'),
  ('verification.view',       'account_verification', 'View network account verification requests'),
  ('verification.review',     'account_verification', 'Approve or reject network account verification manually'),
  ('advertisers.view',        'advertiser_management','View advertiser data'),
  ('advertisers.manage',      'advertiser_management','Manage advertiser accounts'),
  ('networks.view',           'network_management',   'View all networks including disabled'),
  ('networks.manage',         'network_management',   'Create and edit networks'),
  ('services.view',           'service_management',   'View all services and instruction templates'),
  ('services.manage',         'service_management',   'Create and edit services and instruction templates'),
  ('campaigns.view',          'campaign_management',  'View all campaigns'),
  ('campaigns.manage',        'campaign_management',  'Cancel campaigns'),
  ('task_reviews.view',       'task_review',          'View task submissions and reviews'),
  ('task_reviews.review',     'task_review',          'Approve or reject submissions awaiting manual review'),
  ('task_reports.view',       'task_reports',         'View internal task issue reports'),
  ('task_reports.manage',     'task_reports',         'Update the review status of task issue reports'),
  ('pro_campaigns.view',      'pro_campaigns',        'View Pro campaigns'),
  ('pro_campaigns.manage',    'pro_campaigns',        'Edit Pro campaign details'),
  ('deposits.view',           'add_funds',            'View deposit requests and quotes'),
  ('deposits.review',         'add_funds',            'Approve or reject deposit requests'),
  ('payment_methods.manage',  'add_funds',            'Configure payment methods and deposit addresses'),
  ('withdrawals.view',        'withdrawals',          'View withdrawal requests'),
  ('withdrawals.process',     'withdrawals',          'Complete or reject withdrawal requests'),
  ('wallets.view',            'wallet_management',    'View wallets and ledger entries'),
  ('wallets.adjust',          'wallet_management',    'Create administrative wallet adjustments'),
  ('rewards.view',            'reward_commission',    'View reward and commission settings'),
  ('rewards.manage',          'reward_commission',    'Edit service rewards/commissions and achievements'),
  ('support.view',            'support_tickets',      'View support tickets'),
  ('support.reply',           'support_tickets',      'Reply to and update support tickets'),
  ('announcements.view',      'announcements',        'View all announcements'),
  ('announcements.manage',    'announcements',        'Create and edit announcements'),
  ('guides.view',             'guides',               'View all guides'),
  ('guides.manage',           'guides',               'Create and edit guides'),
  ('rules.view',              'al_task_rules',        'View all platform rule versions'),
  ('rules.manage',            'al_task_rules',        'Create and publish platform rule versions'),
  ('analytics.view',          'analytics_revenue',    'View analytics and revenue reports'),
  ('notifications.view',      'notification_management','View notifications'),
  ('notifications.manage',    'notification_management','Send notifications'),
  ('settings.view',           'website_settings',     'View all website settings'),
  ('settings.manage',         'website_settings',     'Edit website settings'),
  ('admin_security.view',     'admin_security',       'View admin activity logs and admin membership'),
  ('admin_security.manage',   'admin_security',       'Assign/revoke admin roles and edit role permissions');

-- Default permission sets (configurable later by a Super Admin).
-- super_admin: everything (also implicit inside has_admin_permission()).
insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id from public.admin_roles r cross join public.admin_permissions p
where r.code = 'super_admin';

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in (
  'dashboard.view','users.view','advertisers.view','campaigns.view',
  'deposits.view','deposits.review','payment_methods.manage',
  'withdrawals.view','withdrawals.process',
  'wallets.view','wallets.adjust','rewards.view','analytics.view'
)
where r.code = 'finance_admin';

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in (
  'dashboard.view','users.view','support.view','support.reply',
  'notifications.view','notifications.manage','announcements.view','guides.view','rules.view'
)
where r.code = 'support_admin';

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in (
  'dashboard.view','users.view','verification.view','verification.review',
  'campaigns.view','campaigns.manage','task_reviews.view','task_reviews.review',
  'task_reports.view','task_reports.manage','pro_campaigns.view','pro_campaigns.manage'
)
where r.code = 'moderator';
