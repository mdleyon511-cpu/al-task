-- A.5.4 — forward-only hardening for Worker task proof object registration.
-- Keeps the already-applied Phase02 migration immutable while ensuring a direct
-- authenticated RPC caller cannot register another user's or another reservation's
-- Storage path. It does not upload files or change Storage policies.
begin;

create or replace function public.submit_task(
  p_reservation_id         uuid,
  p_proof_screenshot_path  text,
  p_proof_note             text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_active_user();
  v_path  text := nullif(btrim(coalesce(p_proof_screenshot_path, '')), '');
  v_note  text := nullif(btrim(coalesce(p_proof_note, '')), '');
  v_cid   uuid;
  v_c     public.campaigns%rowtype;
  v_r     public.task_reservations%rowtype;
  v_id    uuid;
  v_new_count integer;
  v_constraint text;
begin
  if v_path is null then
    raise exception 'proof_screenshot_required' using errcode = 'check_violation';
  end if;

  -- Bind the proof object to this authenticated Worker and this exact reservation.
  -- The forward migration keeps this guard effective when the UI/server action is bypassed.
  if split_part(v_path, '/', 1) <> v_uid::text
     or split_part(v_path, '/', 2) <> p_reservation_id::text
     or v_path !~ (
       '^' || v_uid::text || '/' || p_reservation_id::text ||
       '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg|webp)$'
     ) then
    raise exception 'proof_screenshot_path_invalid' using errcode = 'check_violation';
  end if;

  -- Find the campaign without locking, then lock in the global order.
  select r.campaign_id into v_cid
    from public.task_reservations r
   where r.id = p_reservation_id and r.worker_id = v_uid;
  if not found then
    raise exception 'reservation_not_found' using errcode = 'no_data_found';
  end if;

  select * into v_c from public.campaigns c where c.id = v_cid for update;
  select * into v_r from public.task_reservations r where r.id = p_reservation_id for update;

  if v_r.status <> 'active' then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;
  if v_r.expires_at <= now() then
    raise exception 'reservation_expired' using errcode = 'check_violation';
  end if;
  if v_c.status <> 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;
  if v_c.submitted_count >= v_c.quantity_total then
    raise exception 'campaign_full' using errcode = 'check_violation';
  end if;

  -- Initial status follows the campaign type (regular -> in_queue, pro -> pending).
  -- private.guard_submission_review_mode re-checks this on every insert.
  insert into public.task_submissions (
    campaign_id, worker_id, reservation_id, proof_screenshot_path, proof_note, status, reward_amount
  ) values (
    v_c.id, v_uid, v_r.id, v_path, v_note,
    case v_c.campaign_type when 'pro' then 'pending'::public.submission_status
                           else 'in_queue'::public.submission_status end,
    v_c.worker_reward_snapshot / 1000
  )
  returning id into v_id;

  update public.task_reservations r
     set status = 'completed', released_at = now(), release_reason = 'submitted'
   where r.id = v_r.id;

  v_new_count := v_c.submitted_count + 1;
  update public.campaigns c
     set submitted_count = v_new_count,
         status = case when v_new_count >= c.quantity_total then 'completed'::public.campaign_status else c.status end,
         completed_at = case when v_new_count >= c.quantity_total then now() else c.completed_at end
   where c.id = v_c.id;

  -- Campaign reached its quantity: nothing may stay "In Progress" on it.
  if v_new_count >= v_c.quantity_total then
    update public.task_reservations r
       set status = 'cancelled', released_at = now(), release_reason = 'campaign_completed'
     where r.campaign_id = v_c.id and r.status = 'active';
  end if;

  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ts_screenshot_path_key' then
      raise exception 'proof_screenshot_already_used' using errcode = 'unique_violation';
    end if;
    raise exception 'already_submitted' using errcode = 'unique_violation';
end;
$$;

commit;
