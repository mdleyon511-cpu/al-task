-- Exact row counts for application and Auth tables, plus Storage bucket metadata. Counts only.
select n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and (n.nspname in ('public','private','supabase_migrations')
  or (n.nspname='auth' and c.relname in ('users','identities','sessions','refresh_tokens','mfa_factors'))
  or (n.nspname='storage' and c.relname in ('buckets','objects')))
order by 1
