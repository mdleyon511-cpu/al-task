-- Per-table row count and content hash (values never leave the database, only the MD5), plus sequence positions.
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set extra_float_digits = 1;
select n.nspname||'.'||c.relname,
  (xpath('/row/h/text()', query_to_xml(format(
     'select count(*)||'':''||md5(coalesce(string_agg(md5(%s), '''' order by md5(%s)), '''')) h from %I.%I t',
     x.expr, x.expr, n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
-- storage.objects rows are recreated by the Storage API, so only identity and ownership can be compared.
cross join lateral (select case when n.nspname = 'storage' and c.relname = 'objects'
  then 'row(t.bucket_id, t.name, t.owner_id)::text' else 't::text' end as expr) x
where c.relkind = 'r' and (n.nspname in ('public','private','supabase_migrations')
  or (n.nspname = 'auth' and c.relname <> 'schema_migrations')
  or (n.nspname = 'storage' and c.relname in ('buckets','objects')))
union all
select 'sequence '||schemaname||'.'||sequencename, coalesce(last_value::text, 'unused')
from pg_sequences where schemaname in ('public','private','auth')
order by 1
