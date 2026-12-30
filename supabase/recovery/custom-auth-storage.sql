-- Emits the statements that recreate AL Task's own policies and triggers on Supabase-managed
-- auth/storage tables. The default schema dump leaves these out.
select format('drop policy if exists %I on %I.%I;', policyname, schemaname, tablename) || E'\n' ||
       format('create policy %I on %I.%I as %s for %s to %s', policyname, schemaname, tablename, permissive, cmd,
              (select string_agg(case when r='public' then 'public' else quote_ident(r) end, ', ') from unnest(roles) r))
       || coalesce(' using (' || qual || ')', '') || coalesce(' with check (' || with_check || ')', '') || ';'
from pg_policies where schemaname in ('auth','storage')
union all
select format('drop trigger if exists %I on %I.%I;', t.tgname, n.nspname, c.relname) || E'\n' || pg_get_triggerdef(t.oid) || ';'
from pg_trigger t
join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
join pg_proc p on p.oid=t.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
where not t.tgisinternal and n.nspname in ('auth','storage') and pn.nspname in ('public','private')
