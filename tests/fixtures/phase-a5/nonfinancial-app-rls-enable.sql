-- Phase A5: explicit scratch-only RLS activation for the finance-excluded Phase06/07 app schema.
-- The A4 scratch fixture mirrors the A3 RLS auto-enable outcome for its 13 base tables.
-- New tables are enabled here because this disposable replay does not install Supabase event triggers.
do $a5_rls$
declare
  v_table record;
  v_count integer;
begin
  for v_table in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  loop
    execute format('alter table public.%I enable row level security', v_table.relname);
  end loop;

  select count(*) into v_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and c.relrowsecurity;
  if v_count <> 40 then
    raise exception 'A5 expected 40 public base tables with RLS, found %', v_count;
  end if;
end;
$a5_rls$;
