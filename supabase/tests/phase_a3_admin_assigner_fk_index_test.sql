-- Phase A.3 — regression check for the Admin assigner foreign-key index.
-- Read-only catalog assertions; transaction is rolled back.

begin;

do $a3_fk_index_test$
declare
  v_table oid := to_regclass('public.admin_user_roles');
  v_column smallint;
begin
  if v_table is null then
    raise exception 'A3 FK index test: public.admin_user_roles is missing';
  end if;

  select attnum into v_column
  from pg_attribute
  where attrelid=v_table and attname='assigned_by' and attnum>0 and not attisdropped;

  if v_column is null then
    raise exception 'A3 FK index test: assigned_by is missing';
  end if;

  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid=v_table
      and c.contype='f'
      and c.conname='admin_user_roles_assigned_by_fkey'
      and c.confrelid='public.profiles'::regclass
      and c.conkey=array[v_column]::smallint[]
      and c.confdeltype='n'
  ) then
    raise exception 'A3 FK index test: expected assigned_by foreign key contract is missing';
  end if;

  if not exists (
    select 1
    from pg_index i
    join pg_class idx on idx.oid=i.indexrelid
    where i.indrelid=v_table
      and idx.oid=to_regclass('public.admin_user_roles_assigned_by_idx')
      and i.indisvalid and i.indisready
      and i.indpred is null
      and i.indnkeyatts=1
      and i.indkey[0]=v_column
  ) then
    raise exception 'A3 FK index test: assigned_by foreign key has no valid full supporting index';
  end if;
end;
$a3_fk_index_test$;

rollback;
