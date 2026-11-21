-- KNOWN LIMITATION (Phase 02 database, OWNER DECISION REQUIRED), demonstrated with the real functions.
-- This file passes while the limitation EXISTS: the same non-Latin YouTube handle can be linked by two different
-- users when one enters the literal Unicode username and the other the percent-encoded link.
-- Run with the pgTAP shim / real pgTAP on a scratch database. If it ever FAILS after you apply the proposed
-- migration (supabase/proposed/...), that means the limitation is fixed - then use the proposed test instead.
begin;
select plan(4);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000008a1', 'u1@example.test'), ('00000000-0000-0000-0000-0000000008a2', 'u2@example.test');
create function pg_temp.yt() returns uuid language sql as $f$ select id from public.networks where slug = 'youtube' $f$;
grant execute on function pg_temp.yt() to public;

set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-0000000008a1","role":"authenticated"}';
select lives_ok($$select public.submit_network_account(pg_temp.yt(), '한글채널', null, true, true)$$, 'user 1 links the literal Unicode handle');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-0000000008a2","role":"authenticated"}';
select lives_ok($$select public.submit_network_account(pg_temp.yt(), null, 'https://www.youtube.com/@%ED%95%9C%EA%B8%80%EC%B1%84%EB%84%90', true, true)$$,
  'LIMITATION: user 2 links the SAME channel through its percent-encoded link and is NOT refused');
reset role;
select is((select count(distinct normalized_identifier) from public.user_network_accounts where network_id = pg_temp.yt() and user_id in ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008a2')), 2::bigint, 'LIMITATION: the two identifiers differ in the database');
select is((select count(*) from public.user_network_accounts where network_id = pg_temp.yt() and user_id in ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008a2') and status = 'pending'), 2::bigint, 'LIMITATION: two live pending rows for one real channel');
select * from finish();
rollback;
