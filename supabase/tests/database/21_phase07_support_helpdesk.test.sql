-- Phase 07: Support ticket & help desk (tickets, replies, transitions, priority, assignment, notes, attachments, audit, privileges).
begin;
select plan(92);

insert into auth.users (id, email) values
  ('70000000-0000-0000-0000-000000000001', 'u1@example.test'),
  ('70000000-0000-0000-0000-000000000002', 'u2@example.test'),
  ('70000000-0000-0000-0000-000000000003', 'sup@example.test'),
  ('70000000-0000-0000-0000-000000000004', 'sup2@example.test'),
  ('70000000-0000-0000-0000-000000000005', 'fin@example.test'),
  ('70000000-0000-0000-0000-000000000006', 'viewer@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('70000000-0000-0000-0000-000000000003','support_admin'),('70000000-0000-0000-0000-000000000004','support_admin'),('70000000-0000-0000-0000-000000000005','finance_admin')) u(id, code)
  join public.admin_roles r on r.code = u.code;
-- a custom role with ONLY support.view
insert into public.admin_roles (code, name) values ('support_viewer_t', 'Support viewer');
insert into public.admin_role_permissions (role_id, permission_id)
  select r.id, p.id from public.admin_roles r, public.admin_permissions p where r.code = 'support_viewer_t' and p.code = 'support.view';
insert into public.admin_user_roles (user_id, role_id) select '70000000-0000-0000-0000-000000000006', id from public.admin_roles where code = 'support_viewer_t';


-- structure -------------------------------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.support_tickets', 'SELECT'), 'S1. browsers cannot read support_tickets directly');
select ok(not has_table_privilege('authenticated', 'public.support_messages', 'INSERT'), 'S2. browsers cannot write support_messages directly');
select ok(not has_table_privilege('authenticated', 'public.support_internal_notes', 'SELECT'), 'S3. internal notes are not readable by any API role');
select ok(not has_table_privilege('authenticated', 'public.support_ticket_events', 'SELECT'), 'S4. the audit events are not readable directly');
select ok(not has_table_privilege('authenticated', 'public.support_attachments', 'SELECT'), 'S5. attachment metadata is not readable directly');
select ok(not has_function_privilege('anon', 'public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)', 'EXECUTE'), 'S6. anon cannot create tickets');
select ok(not has_function_privilege('anon', 'public.admin_support_list(text,text,text,text,text,text,integer,integer)', 'EXECUTE'), 'S7. anon cannot list tickets');
select ok(not has_function_privilege('authenticated', 'private.support_log_event(uuid,text,text,text,text,text,uuid,jsonb)', 'EXECUTE'), 'S8. the event writer is private');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('support_internal_notes','support_attachments','support_ticket_events','support_tickets','support_messages') and c.relrowsecurity), 5::bigint, 'S9. RLS is enabled on all five support tables');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'support\_%' or p.proname like 'admin\_support\_%') and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 0::bigint, 'S10. every support function has a fixed search_path');
select is((select count(*) from public.admin_permissions where code in ('support.view','support.reply','support.manage_status','support.assign','support.priority','support.notes','support.audit','support.reopen')), 8::bigint, 'S11. the eight support permissions exist');
select is((select count(*) from public.admin_user_roles aur join public.admin_roles r on r.id = aur.role_id where r.code = 'super_admin' and aur.user_id::text like '70000000%'), 0::bigint, 'S12. the migration creates no Super Admin');
select ok((select bool_and(not public) from storage.buckets where id = 'support-attachments') and (select count(*) from storage.buckets where id = 'support-attachments') = 1, 'S13. the support bucket exists and is private');

-- creation ---------------------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select lives_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000001', 'key-aaaaaaaaaaaaaaaa1', 'worker', 'technical', 'App will not open', 'The application crashes on start.', null)$$, 'C1. a worker creates a ticket');
select is((select public.support_create_ticket('71000000-0000-0000-0000-000000000009', 'key-aaaaaaaaaaaaaaaa1', 'worker', 'technical', 'App will not open', 'The application crashes on start.', null) ->> 'duplicate'), 'true', 'C2. the same idempotency key returns the existing ticket');
reset role;
select is((select count(*) from public.support_tickets where user_id = '70000000-0000-0000-0000-000000000001'), 1::bigint, 'C3. a double submit created exactly one ticket');
select is((select status::text || '/' || priority || '/' || panel_role::text from public.support_tickets where id = '71000000-0000-0000-0000-000000000001'), 'open/normal/worker', 'C4. initial Open, default Normal, the Worker mode is recorded');
select ok((select ticket_number from public.support_tickets where id = '71000000-0000-0000-0000-000000000001') >= 1000, 'C5. a human readable ticket number is assigned');
select is((select event_type from public.support_ticket_events where ticket_id = '71000000-0000-0000-0000-000000000001'), 'created', 'C6. a created event was recorded');
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000002', 'key-bbbbbbbbbbbbbbbb2', 'worker', 'bogus', 'Subject here', 'A long enough description', null)$$, '23514', 'invalid_category', 'C7. an unknown category is refused');
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000002', 'key-bbbbbbbbbbbbbbbb2', 'worker', 'other', 'ab', 'A long enough description', null)$$, '23514', 'invalid_subject', 'C8. a short subject is refused');
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000002', 'key-bbbbbbbbbbbbbbbb2', 'worker', 'other', 'Subject here', 'short', null)$$, '23514', 'invalid_description', 'C9. a short description is refused');
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000002', 'bad', 'worker', 'other', 'Subject here', 'A long enough description', null)$$, '23514', 'invalid_request', 'C10. a malformed idempotency key is refused');
select lives_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000003', 'key-cccccccccccccccc3', 'advertiser', 'campaign_related', 'Campaign question', 'How do I edit my campaign budget?', null)$$, 'C11. the same account creates a ticket from Advertiser mode');
reset role;
select is((select panel_role::text from public.support_tickets where id = '71000000-0000-0000-0000-000000000003'), 'advertiser', 'C12. the ticket shows it came from Advertiser mode');

-- attachments ------------------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select lives_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000004', 'key-dddddddddddddddd4', 'worker', 'other', 'With a file', 'Here is a screenshot of the problem.',
  jsonb_build_array(jsonb_build_object('id','72000000-0000-0000-0000-000000000001','mime','image/png','size',1000,'sha256',repeat('a',64),'name','../../evil<script>.png')))$$, 'A1. a ticket with one attachment');
reset role;
select is((select object_path from public.support_attachments where id = '72000000-0000-0000-0000-000000000001'), '70000000-0000-0000-0000-000000000001/71000000-0000-0000-0000-000000000004/72000000-0000-0000-0000-000000000001.png', 'A2. the object path is derived from owner/ticket/attachment ids');
select ok((select original_name from public.support_attachments where id = '72000000-0000-0000-0000-000000000001') !~ '[<>/\\]', 'A3. the stored file name is sanitised');
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000005', 'key-eeeeeeeeeeeeeeee5', 'worker', 'other', 'Bad file', 'Here is a screenshot of the problem.',
  jsonb_build_array(jsonb_build_object('id','72000000-0000-0000-0000-000000000002','mime','text/html','size',1000,'sha256',repeat('a',64),'name','x.html')))$$, '23514', 'invalid_attachment', 'A4. an HTML attachment is refused');
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000005', 'key-eeeeeeeeeeeeeeee5', 'worker', 'other', 'Big file', 'Here is a screenshot of the problem.',
  jsonb_build_array(jsonb_build_object('id','72000000-0000-0000-0000-000000000002','mime','image/png','size',5242881,'sha256',repeat('a',64),'name','x.png')))$$, '23514', 'invalid_attachment', 'A5. an attachment over 5 MB is refused');
select throws_ok($$select public.support_create_ticket('71000000-0000-0000-0000-000000000005', 'key-eeeeeeeeeeeeeeee5', 'worker', 'other', 'Many files', 'Here is a screenshot of the problem.',
  (select jsonb_agg(jsonb_build_object('id', format('72000000-0000-0000-0000-00000000010%s', g)::text,'mime','image/png','size',10,'sha256',repeat(g::text,64),'name','x.png')) from generate_series(1,4) g))$$, '23514', 'too_many_attachments', 'A6. four attachments in one message are refused');
select throws_ok($$select public.support_reply('71000000-0000-0000-0000-000000000004', 'rep-aaaaaaaaaaaaaaaa11', 'again', jsonb_build_array(jsonb_build_object('id','72000000-0000-0000-0000-000000000003','mime','image/png','size',10,'sha256',repeat('a',64),'name','a.png'), jsonb_build_object('id','72000000-0000-0000-0000-000000000004','mime','image/png','size',10,'sha256',repeat('a',64),'name','b.png')))$$, '23505', null, 'A7. the same file twice in one message is refused (duplicate metadata)');
select is((public.support_attachment_access('71000000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-000000000001') ->> 'bucket'), 'support-attachments', 'A8. the owner may download');
select throws_ok($$select public.support_attachment_access('71000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000001')$$, 'P0002', 'attachment_not_found', 'A9. a mismatched ticket/attachment pair is refused');
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000002","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.support_attachment_access('71000000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-000000000001')$$, 'P0002', 'attachment_not_found', 'A10. another user cannot download');
reset role;

-- ownership / isolation --------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000002","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.support_my_ticket('71000000-0000-0000-0000-000000000001')$$, 'P0002', 'ticket_not_found', 'O1. another user cannot open the ticket');
select throws_ok($$select public.support_reply('71000000-0000-0000-0000-000000000001', 'rep-bbbbbbbbbbbbbbbb22', 'hi')$$, 'P0002', 'ticket_not_found', 'O2. another user cannot reply');
select throws_ok($$select public.support_close_ticket('71000000-0000-0000-0000-000000000001')$$, 'P0002', 'ticket_not_found', 'O3. another user cannot close');
select is((public.support_my_tickets('all') ->> 'total')::int, 0, 'O4. another user sees an empty list');
select throws_ok($$select public.admin_support_list()$$, '42501', null, 'O5. a plain user cannot use the admin list');
reset role;

-- replies and transitions ------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select lives_ok($$select public.support_reply('71000000-0000-0000-0000-000000000001', 'rep-cccccccccccccccc33', 'More details here')$$, 'R1. the owner replies');
select is((public.support_reply('71000000-0000-0000-0000-000000000001', 'rep-cccccccccccccccc33', 'More details here') ->> 'duplicate'), 'true', 'R2. a duplicate reply (same key) is not stored twice');
reset role;
select is((select count(*) from public.support_messages where ticket_id = '71000000-0000-0000-0000-000000000001'), 1::bigint, 'R3. exactly one message');
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select is((public.admin_support_reply('71000000-0000-0000-0000-000000000001', 'adm-aaaaaaaaaaaaaaaa44', 'We are looking') ->> 'status'), 'in_progress', 'R4. an admin reply moves Open to In Progress (never closes)');
select is((public.admin_support_set_status('71000000-0000-0000-0000-000000000001', 'waiting_for_user', 'in_progress') ->> 'status'), 'waiting_for_user', 'R5. admin: In Progress -> Waiting for User');
select throws_ok($$select public.admin_support_set_status('71000000-0000-0000-0000-000000000001', 'resolved', 'in_progress')$$, '40001', 'ticket_state_changed', 'R6. a stale expected status is a conflict');
select throws_ok($$select public.admin_support_set_status('71000000-0000-0000-0000-000000000001', 'closed')$$, '23514', 'invalid_status', 'R7. an admin cannot set Closed');
select throws_ok($$select public.admin_support_set_status('71000000-0000-0000-0000-000000000001', 'waiting_for_user')$$, '23514', 'status_unchanged', 'R8. a no-op status change is refused');
select is((public.admin_support_reply('71000000-0000-0000-0000-000000000001', 'adm-bbbbbbbbbbbbbbbb55', 'Please send more') ->> 'status'), 'waiting_for_user', 'R9. an admin reply to Waiting for User keeps it waiting');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select is((public.support_reply('71000000-0000-0000-0000-000000000001', 'rep-dddddddddddddddd66', 'Here it is') ->> 'status'), 'in_progress', 'R10. a user reply to Waiting for User moves it to In Progress');
select is((public.support_my_ticket('71000000-0000-0000-0000-000000000001') -> 'messages' -> 0 ->> 'sender'), 'user', 'R11. the owner sees the public conversation');
select ok(not (public.support_my_ticket('71000000-0000-0000-0000-000000000001')::text ~ '(priority|internal|assigned|object_path|bucket)'), 'R12. the owner view never exposes priority, assignment, notes or storage paths');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select is((public.admin_support_set_status('71000000-0000-0000-0000-000000000001', 'resolved') ->> 'status'), 'resolved', 'R13. admin resolves');
select throws_ok($$select public.admin_support_reply('71000000-0000-0000-0000-000000000001', 'adm-cccccccccccccccc77', 'late')$$, '23514', 'ticket_not_replyable', 'R14. no reply on a Resolved ticket');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.support_reply('71000000-0000-0000-0000-000000000001', 'rep-eeeeeeeeeeeeeeee88', 'more')$$, '23514', 'ticket_not_replyable', 'R15. the owner cannot reply to a Resolved ticket (and cannot reopen)');
select is((public.support_close_ticket('71000000-0000-0000-0000-000000000001') ->> 'status'), 'closed', 'R16. the owner closes a Resolved ticket');
select is((public.support_close_ticket('71000000-0000-0000-0000-000000000001') ->> 'duplicate'), 'true', 'R17. closing twice is harmless');
reset role;
select ok((select closed_at is not null and closed_by = '70000000-0000-0000-0000-000000000001' from public.support_tickets where id = '71000000-0000-0000-0000-000000000001'), 'R18. closed_at/closed_by were set by the database');
select throws_ok($$update public.support_tickets set status = 'open' where id = '71000000-0000-0000-0000-000000000001'$$, '23001', 'invalid_ticket_transition', 'R19. a raw UPDATE cannot reopen (the trigger needs a documented operation)');
select throws_ok($$update public.support_tickets set subject = 'changed' where id = '71000000-0000-0000-0000-000000000001'$$, '23001', null, 'R20. the original ticket cannot be edited');

-- reopen -----------------------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.admin_support_reopen('71000000-0000-0000-0000-000000000001')$$, '42501', null, 'P1. the owner cannot reopen');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000006","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.admin_support_reopen('71000000-0000-0000-0000-000000000001')$$, '42501', null, 'P2. an admin without support.reopen cannot reopen');
select throws_ok($$select public.admin_support_reply('71000000-0000-0000-0000-000000000001', 'adm-dddddddddddddddd99', 'x')$$, '42501', null, 'P3. view-only admin cannot reply');
select throws_ok($$select public.admin_support_add_note('71000000-0000-0000-0000-000000000001', 'x')$$, '42501', null, 'P4. view-only admin cannot write notes');
select is((public.admin_support_ticket('71000000-0000-0000-0000-000000000001') -> 'notes')::text, 'null', 'P5. view-only admin does not receive internal notes');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000005","role":"authenticated"}'; set local role authenticated;
select throws_ok($$select public.admin_support_list()$$, '42501', null, 'P6. finance admin has no support access');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select is((public.admin_support_reopen('71000000-0000-0000-0000-000000000001', 'closed') ->> 'status'), 'in_progress', 'P7. an authorised admin reopens a Closed ticket into an active status');
select throws_ok($$select public.admin_support_reopen('71000000-0000-0000-0000-000000000001')$$, '23001', 'invalid_ticket_transition', 'P8. reopening an active ticket is refused');
reset role;
select is((select count(*) from public.support_tickets where user_id = '70000000-0000-0000-0000-000000000001' and subject = 'App will not open'), 1::bigint, 'P9. reopening created no duplicate ticket');
select ok((select closed_at is null and closed_by is null and resolved_at is null and reopened_count = 1 from public.support_tickets where id = '71000000-0000-0000-0000-000000000001'), 'P10. reopen cleared the closure fields');

-- priority, assignment, notes, audit -------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select is((public.admin_support_set_priority('71000000-0000-0000-0000-000000000001', 'urgent') ->> 'priority'), 'urgent', 'Q1. priority change');
select throws_ok($$select public.admin_support_set_priority('71000000-0000-0000-0000-000000000001', 'critical')$$, '23514', 'invalid_priority', 'Q2. an unknown priority is refused');
select lives_ok($$select public.admin_support_assign('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000004')$$, 'Q3. assign to a valid admin');
select throws_ok($$select public.admin_support_assign('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002')$$, '23514', 'invalid_assignee', 'Q4. a plain user cannot be assigned');
select throws_ok($$select public.admin_support_assign('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000005')$$, '23514', 'invalid_assignee', 'Q5. an admin without support.view cannot be assigned');
select lives_ok($$select public.admin_support_add_note('71000000-0000-0000-0000-000000000001', 'secret internal remark')$$, 'Q6. an internal note');
select is((public.admin_support_ticket('71000000-0000-0000-0000-000000000001') -> 'notes' -> 0 ->> 'body'), 'secret internal remark', 'Q7. admins with support.notes read it');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select ok(not (public.support_my_ticket('71000000-0000-0000-0000-000000000001')::text like '%secret internal remark%'), 'Q8. the owner never sees internal notes');
select ok(not (public.support_my_ticket('71000000-0000-0000-0000-000000000001')::text ~ 'priority_changed|assigned|internal_note'), 'Q9. the owner history hides admin-only events');
reset role;
select throws_ok($$delete from public.support_internal_notes$$, '23001', null, 'Q10. notes cannot be deleted');
select throws_ok($$update public.support_ticket_events set new_value = 'x'$$, '23001', null, 'Q11. audit events are immutable');
select ok((select count(*) from public.admin_activity_logs where action in ('support_priority_change','support_assign','support_reopen','support_reply','support_internal_note','support_status_change')) >= 6, 'Q12. admin actions reach the admin activity log');
select is((select count(*) from public.support_ticket_events where ticket_id = '71000000-0000-0000-0000-000000000001' and event_type in ('priority_changed','assigned','internal_note') and visibility = 'admin'), 3::bigint, 'Q13. admin-only events are flagged admin');

-- lists ------------------------------------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select ok((public.admin_support_list('urgent') ->> 'total')::int >= 1, 'L1. the urgent view lists the urgent unresolved ticket');
select is((public.admin_support_list('unassigned', p_search => 'Campaign') ->> 'total')::int, 1, 'L2. search + unassigned view');
select is((public.admin_support_list('stale') ->> 'total')::int, 0, 'L3. nothing is stale yet');
select throws_ok($$select public.admin_support_list('bogus')$$, '23514', 'invalid_filter', 'L4. an unknown view is refused');
select is((public.admin_support_list('all', p_search => '%') ->> 'total')::int, 0, 'L5. wildcard characters in the search are literal');
select is(jsonb_array_length(public.admin_support_list('all', p_limit => 1000) -> 'rows'), (public.admin_support_list('all') ->> 'total')::int, 'L6. the page size is capped and results are bounded');
reset role;
alter table public.support_tickets disable trigger st_set_updated_at;
update public.support_tickets set updated_at = now() - interval '5 days' where id = '71000000-0000-0000-0000-000000000003';
alter table public.support_tickets enable trigger st_set_updated_at;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000003","role":"authenticated"}'; set local role authenticated;
select is((public.admin_support_list('stale') ->> 'total')::int, 1, 'L7. stale is computed from real timestamps');
reset role;
set local "request.jwt.claims" to '{"sub":"70000000-0000-0000-0000-000000000001","role":"authenticated"}'; set local role authenticated;
select is((public.support_my_tickets('open', p_category => 'technical') ->> 'total')::int, 1, 'L8. owner list: open view + category filter');
select is((public.support_my_tickets('closed') ->> 'total')::int, 0, 'L9. owner list: closed view is empty after the reopen');
reset role;

select * from finish();
rollback;
