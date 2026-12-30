-- Correct Phase 10 private evidence registration path matching and serialize the 3-item cap.
create or replace function public.trust_add_appeal_evidence(
  p_appeal_id uuid,
  p_object_path text,
  p_original_name text,
  p_mime_type text,
  p_size_bytes integer,
  p_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_appeal public.account_appeals%rowtype;
  v_id uuid;
  v_expected text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode='28000'; end if;

  -- Lock the appeal row so concurrent uploads cannot exceed the evidence limit.
  select * into v_appeal
  from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid
  for update;

  if not found or v_appeal.status not in ('pending','in_review') then
    raise exception 'appeal_not_open' using errcode='check_violation';
  end if;

  -- A dot in a POSIX/ARE pattern is written as [.] (not a double-escaped backslash).
  v_expected := '^'||v_uid::text||'/'||p_appeal_id::text||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](png|jpg|webp)$';

  if char_length(coalesce(p_object_path,'')) > 512 or p_object_path !~ v_expected then
    raise exception 'invalid_evidence_path' using errcode='check_violation';
  end if;

  if p_mime_type not in ('image/png','image/jpeg','image/webp')
     or p_size_bytes not between 1 and 5242880
     or coalesce(p_sha256,'') !~ '^[0-9a-f]{64}$'
     or char_length(btrim(coalesce(p_original_name,''))) not between 1 and 120 then
    raise exception 'invalid_evidence_metadata' using errcode='check_violation';
  end if;

  if (select count(*) from public.account_appeal_evidence e where e.appeal_id=p_appeal_id) >= 3 then
    raise exception 'evidence_limit_reached' using errcode='check_violation';
  end if;

  if exists (select 1 from public.account_appeal_evidence e where e.appeal_id=p_appeal_id and e.sha256=p_sha256) then
    raise exception 'duplicate_evidence' using errcode='unique_violation';
  end if;

  insert into public.account_appeal_evidence(appeal_id,user_id,object_path,original_name,mime_type,size_bytes,sha256)
  values (p_appeal_id,v_uid,p_object_path,btrim(p_original_name),p_mime_type,p_size_bytes,p_sha256)
  returning id into v_id;

  perform private.trust_write_appeal_event(
    p_appeal_id,v_uid,'evidence_added',null,null,'public',
    'Additional evidence was added to your appeal.',v_uid,'user',jsonb_build_object('evidence_id',v_id)
  );
  return v_id;
end;
$function$;

comment on function public.trust_add_appeal_evidence(uuid,text,text,text,integer,text)
is 'Registers private owner-scoped appeal evidence. Locks the appeal, enforces a three-file cap and validates a strict UUID-based object path.';
