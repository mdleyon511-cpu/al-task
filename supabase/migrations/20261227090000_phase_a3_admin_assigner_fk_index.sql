-- Phase A.3 — index the nullable Admin assigner foreign key.
-- This closes the only unindexed public foreign key found in the Staging audit.
-- It does not change RLS, table privileges, role assignments, or Admin RPC access.

do $preflight$
declare
  v_table oid := to_regclass('public.admin_user_roles');
  v_assigned_by smallint;
begin
  if v_table is null then
    raise exception 'A3 FK index preflight: public.admin_user_roles is missing';
  end if;

  select attnum into v_assigned_by
  from pg_attribute
  where attrelid=v_table and attname='assigned_by' and attnum>0 and not attisdropped;

  if v_assigned_by is null then
    raise exception 'A3 FK index preflight: admin_user_roles.assigned_by is missing';
  end if;

  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid=v_table
      and c.contype='f'
      and c.conname='admin_user_roles_assigned_by_fkey'
      and c.confrelid='public.profiles'::regclass
      and c.conkey=array[v_assigned_by]::smallint[]
      and c.confdeltype='n'
  ) then
    raise exception 'A3 FK index preflight: expected assigned_by -> profiles(id) ON DELETE SET NULL constraint is missing';
  end if;
end;
$preflight$;

create index if not exists admin_user_roles_assigned_by_idx
  on public.admin_user_roles (assigned_by);

comment on index public.admin_user_roles_assigned_by_idx is
  'Supports the admin_user_roles.assigned_by foreign key to profiles(id), including profile delete/set-null checks.';

do $verify$
declare
  v_table oid := 'public.admin_user_roles'::regclass;
  v_column smallint;
begin
  select attnum into v_column
  from pg_attribute
  where attrelid=v_table and attname='assigned_by' and attnum>0 and not attisdropped;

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
    raise exception 'A3 FK index verification: expected valid single-column assigned_by index was not created';
  end if;

  if not exists (
    select 1 from pg_constraint c
    where c.conrelid=v_table
      and c.conname='admin_user_roles_assigned_by_fkey'
      and c.contype='f'
      and c.confdeltype='n'
  ) then
    raise exception 'A3 FK index verification: foreign key contract changed unexpectedly';
  end if;
end;
$verify$;
