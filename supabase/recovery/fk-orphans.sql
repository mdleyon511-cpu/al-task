-- Data is loaded with session_replication_role=replica, which skips FK triggers. So re-check every FK.
select con.conname, (xpath('/row/c/text()', query_to_xml(format(
  'select count(*) c from %s child where %s and not exists (select 1 from %s parent where %s)',
  con.conrelid::regclass,
  (select string_agg(format('child.%I is not null', a.attname), ' and ') from unnest(con.conkey) k join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k),
  con.confrelid::regclass,
  (select string_agg(format('parent.%I = child.%I', pa.attname, ca.attname), ' and ')
     from unnest(con.conkey, con.confkey) as k(c, p)
     join pg_attribute ca on ca.attrelid=con.conrelid and ca.attnum=k.c
     join pg_attribute pa on pa.attrelid=con.confrelid and pa.attnum=k.p)), false, true, '')))[1]::text::bigint as orphans
from pg_constraint con join pg_namespace n on n.oid=con.connamespace
where con.contype='f' and n.nspname in ('public','private','auth','storage')
order by 1
