-- A.4 only: minimum Supabase-compatible Auth/Storage metadata for an
-- isolated PostgreSQL 17.12 scratch database. This file is never run on Staging.
begin;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then
    execute 'create role authenticated nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then
    execute 'create role service_role nologin bypassrls';
  end if;
end;
$roles$;

create schema if not exists auth;
create table auth.users (
  id uuid primary key,
  aud text,
  role text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_sso_user boolean not null default false,
  is_anonymous boolean not null default false
);

create or replace function auth.uid()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$function$;

create or replace function auth.role()
returns text
language sql
stable
set search_path = ''
as $function$
  select nullif(current_setting('request.jwt.claim.role', true), '');
$function$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to public;
grant execute on function auth.role() to public;

create schema if not exists storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id) on delete cascade,
  name text not null,
  owner text,
  metadata jsonb not null default '{}'::jsonb
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

create or replace function storage.foldername(name text)
returns text[]
language sql
immutable
set search_path = ''
as $function$
  select case
    when coalesce(name, '') = '' or position('/' in name) = 0 then array[]::text[]
    else (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
  end;
$function$;

grant usage on schema storage to anon, authenticated, service_role;
grant select on storage.buckets, storage.objects to anon, authenticated, service_role;
grant execute on function storage.foldername(text) to public;

grant usage on schema public to anon, authenticated, service_role;

commit;
