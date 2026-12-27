-- A5.4 scratch-only Supabase Storage catalog adapter.
-- It models only the Storage catalog columns and foldername() predicate needed
-- for the exact A3.4 policy migration. It does NOT implement the Storage HTTP API,
-- upload bytes, signed URLs, CDN, object versioning, or remote Supabase behavior.

create schema storage;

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
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);

alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

create function storage.foldername(name text)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    array_agg(parts.part order by parts.ordinality),
    array[]::text[]
  )
  from pg_catalog.unnest(pg_catalog.string_to_array(name, '/'))
       with ordinality as parts(part, ordinality)
  where parts.ordinality < pg_catalog.cardinality(pg_catalog.string_to_array(name, '/'));
$$;

grant usage on schema storage to anon, authenticated, service_role;
grant select, insert on storage.objects to anon, authenticated;
grant all on storage.objects, storage.buckets to service_role;
