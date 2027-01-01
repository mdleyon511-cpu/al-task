-- Run BEFORE schema.sql on the restore target (Supabase restore guide). A new stack can grant anon /
-- authenticated / service_role more than the source did; the dump only ADDS the source's grants.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
