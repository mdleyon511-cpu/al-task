-- Read-only schema fingerprint: one row per object, definition reduced to an MD5. No table data.
set search_path = '';
with app(nsp) as (values ('public'), ('private')),
rel as (
  select c.*, n.nspname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in (select nsp from app)
),
items(kind, name, def) as (
  select 'table', r.nspname||'.'||r.relname, 'rls='||r.relrowsecurity||' force='||r.relforcerowsecurity from rel r where r.relkind in ('r','p')
  union all select 'column', r.nspname||'.'||r.relname||'.'||a.attname,
      format_type(a.atttypid,a.atttypmod)||' notnull='||a.attnotnull||' default='||coalesce(pg_get_expr(d.adbin,d.adrelid),'')
    from rel r join pg_attribute a on a.attrelid=r.oid and a.attnum>0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid=r.oid and d.adnum=a.attnum where r.relkind in ('r','p','v','m')
  union all select 'view', r.nspname||'.'||r.relname, pg_get_viewdef(r.oid)||coalesce(r.reloptions::text,'') from rel r where r.relkind in ('v','m')
  union all select 'index', i.schemaname||'.'||i.indexname, i.indexdef from pg_indexes i where i.schemaname in (select nsp from app)
  union all select 'constraint', r.nspname||'.'||r.relname||'.'||c.conname, pg_get_constraintdef(c.oid) from pg_constraint c join rel r on r.oid=c.conrelid
  union all select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', pg_get_functiondef(p.oid)
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in (select nsp from app) and p.prokind in ('f','p')
      and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
  union all select 'trigger', n.nspname||'.'||c.relname||'.'||t.tgname, pg_get_triggerdef(t.oid)||' enabled='||t.tgenabled::text
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    join pg_proc p on p.oid=t.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
    where not t.tgisinternal and (n.nspname in (select nsp from app) or pn.nspname in (select nsp from app))
  union all select 'policy', schemaname||'.'||tablename||'.'||policyname, permissive||cmd||roles::text||coalesce(qual,'')||'|'||coalesce(with_check,'')
    from pg_policies where schemaname in ('public','private','storage','auth')
  union all select 'enum', n.nspname||'.'||t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder)
    from pg_type t join pg_enum e on e.enumtypid=t.oid join pg_namespace n on n.oid=t.typnamespace where n.nspname in (select nsp from app) group by 1,2
  union all select 'table_grant', r.nspname||'.'||r.relname, coalesce((select string_agg(g, ',' order by g) from (
      select coalesce(pg_get_userbyid(nullif(x.grantee,0)),'PUBLIC')||':'||x.privilege_type g from aclexplode(r.relacl) x) s
      where split_part(g,':',1) in ('PUBLIC','anon','authenticated','service_role')),'')
    from rel r where r.relkind in ('r','p','v','m')
  union all select 'function_grant', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', coalesce((select string_agg(g, ',' order by g) from (
      select coalesce(pg_get_userbyid(nullif(x.grantee,0)),'PUBLIC') g from aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) x) s
      where g in ('PUBLIC','anon','authenticated','service_role')),'')
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in (select nsp from app)
  union all select 'column_grant', r.nspname||'.'||r.relname||'.'||a.attname, (select string_agg(coalesce(pg_get_userbyid(nullif(x.grantee,0)),'PUBLIC')||':'||x.privilege_type, ',' order by coalesce(pg_get_userbyid(nullif(x.grantee,0)),'PUBLIC')||':'||x.privilege_type) from aclexplode(a.attacl) x)
    from rel r join pg_attribute a on a.attrelid=r.oid and a.attnum>0 and not a.attisdropped where a.attacl is not null
  union all select 'schema_grant', n.nspname, coalesce((select string_agg(g, ',' order by g) from (
      select coalesce(pg_get_userbyid(nullif(x.grantee,0)),'PUBLIC')||':'||x.privilege_type g from aclexplode(n.nspacl) x) s
      where split_part(g,':',1) in ('PUBLIC','anon','authenticated','service_role')),'')
    from pg_namespace n where n.nspname in (select nsp from app)
  union all select 'bucket', id, 'public='||public||' limit='||coalesce(file_size_limit::text,'')||' mime='||coalesce(allowed_mime_types::text,'') from storage.buckets
)
select kind, name, md5(regexp_replace(def, '\s+', ' ', 'g')) as hash from items order by 1, 2
