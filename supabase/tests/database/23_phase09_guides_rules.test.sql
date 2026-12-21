-- Phase 09: Guides, Knowledge Base and Rules Center (lifecycle, versions, visibility, search, rules versioning, effective dates,
-- acknowledgements, notification integration, RLS, privileges, audit).
begin;
select plan(283);

-- ---- fixtures -------------------------------------------------------------------------------------------------------------
insert into auth.users (id, email, encrypted_password) values
  ('90000000-0000-0000-0000-000000000001', 'p9admin@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000002', 'p9viewer@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000003', 'p9editor@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000004', 'p9super@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000005', 'p9support@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000006', 'p9workeronly@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000007', 'p9advonly@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000008', 'p9dual@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000009', 'p9userb@example.test', 'hash0'),
  ('90000000-0000-0000-0000-000000000010', 'p9suspended@example.test', 'hash0');
update public.profiles set username = 'p9_' || right(id::text, 2) where id::text like '90000000-0000-0000-0000-0000000000%';
delete from public.user_roles where user_id = '90000000-0000-0000-0000-000000000006' and role = 'advertiser';
delete from public.user_roles where user_id = '90000000-0000-0000-0000-000000000007' and role = 'worker';
update public.profiles set account_status = 'suspended' where id = '90000000-0000-0000-0000-000000000010';
insert into public.admin_roles (code, name) values ('p9_content_admin', 'P9 content admin'), ('p9_viewer', 'P9 viewer'), ('p9_editor', 'P9 editor');
insert into public.admin_role_permissions (role_id, permission_id)
  select r.id, p.id from public.admin_roles r, public.admin_permissions p
   where (r.code = 'p9_content_admin' and (p.code like 'guides.%' or p.code like 'rules.%'))
      or (r.code = 'p9_viewer' and p.code in ('guides.view', 'rules.view'))
      or (r.code = 'p9_editor' and p.code in ('guides.view', 'guides.create', 'guides.edit', 'rules.view', 'rules.create', 'rules.edit'));
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('90000000-0000-0000-0000-000000000001','p9_content_admin'),('90000000-0000-0000-0000-000000000002','p9_viewer'),
    ('90000000-0000-0000-0000-000000000003','p9_editor'),('90000000-0000-0000-0000-000000000004','super_admin'),('90000000-0000-0000-0000-000000000005','support_admin')) u(id, code)
  join public.admin_roles r on r.code = u.code;
-- user B switched the announcements category off
insert into public.notification_preferences (user_id, category_code, enabled) values ('90000000-0000-0000-0000-000000000009', 'announcements', false);

-- ---- S. structure / privileges ---------------------------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.guides', 'INSERT') and not has_table_privilege('authenticated', 'public.guides', 'UPDATE') and not has_table_privilege('authenticated', 'public.guides', 'DELETE'), 'S1. browsers cannot write guides');
select ok(not has_table_privilege('authenticated', 'public.guide_categories', 'INSERT') and not has_table_privilege('authenticated', 'public.guide_categories', 'UPDATE') and not has_table_privilege('authenticated', 'public.guide_categories', 'DELETE'), 'S2. browsers cannot write guide categories');
select ok(not has_table_privilege('authenticated', 'public.platform_rules', 'INSERT') and not has_table_privilege('authenticated', 'public.platform_rules', 'UPDATE') and not has_table_privilege('authenticated', 'public.platform_rule_versions', 'INSERT') and not has_table_privilege('authenticated', 'public.platform_rule_versions', 'UPDATE') and not has_table_privilege('authenticated', 'public.platform_rule_versions', 'DELETE'), 'S3. browsers cannot write rules or rule versions');
select ok(not has_table_privilege('authenticated', 'public.guide_versions', 'INSERT') and not has_table_privilege('authenticated', 'public.guide_versions', 'UPDATE') and not has_table_privilege('authenticated', 'public.rule_acknowledgements', 'INSERT') and not has_table_privilege('authenticated', 'public.rule_acknowledgements', 'UPDATE') and not has_table_privilege('authenticated', 'public.rule_acknowledgements', 'DELETE'), 'S4. browsers cannot write versions or acknowledgements');
select ok(not has_table_privilege('anon', 'public.guides', 'SELECT') and not has_table_privilege('anon', 'public.guide_versions', 'SELECT') and not has_table_privilege('anon', 'public.rule_acknowledgements', 'SELECT') and not has_table_privilege('anon', 'public.platform_rule_versions', 'SELECT'), 'S5. anonymous visitors read none of the Phase 09 tables');
select ok((select relrowsecurity from pg_class where oid = 'public.guide_versions'::regclass) and (select relrowsecurity from pg_class where oid = 'public.rule_acknowledgements'::regclass), 'S6. RLS is on for both new tables');
select is((select count(*) from public.admin_permissions where code in ('guides.create','guides.edit','guides.publish','guides.archive','guides.categories','rules.create','rules.edit','rules.publish','rules.acknowledgements')), 9::bigint, 'S7. the nine new permissions exist');
select is((select count(*) from public.admin_role_permissions arp join public.admin_roles r on r.id = arp.role_id join public.admin_permissions p on p.id = arp.permission_id where r.code = 'support_admin' and p.code in ('guides.create','guides.edit','guides.publish','guides.archive','guides.categories','rules.create','rules.edit','rules.publish','rules.acknowledgements')), 0::bigint, 'S8. support_admin was granted none of them');
select is((select count(*) from public.admin_roles r where r.code <> 'super_admin' and exists (select 1 from public.admin_role_permissions a join public.admin_permissions m on m.id = a.permission_id where a.role_id = r.id and m.code = 'guides.manage') and not exists (select 1 from public.admin_role_permissions a join public.admin_permissions m on m.id = a.permission_id where a.role_id = r.id and m.code = 'guides.publish')), 0::bigint, 'S9. every role that holds guides.manage also received the new guide permissions');
select is((select count(*) from public.admin_roles r where r.code <> 'super_admin' and exists (select 1 from public.admin_role_permissions a join public.admin_permissions m on m.id = a.permission_id where a.role_id = r.id and m.code = 'rules.manage') and not exists (select 1 from public.admin_role_permissions a join public.admin_permissions m on m.id = a.permission_id where a.role_id = r.id and m.code = 'rules.publish')), 0::bigint, 'S10. every role that holds rules.manage also received the new rule permissions');
select ok(not has_function_privilege('anon', 'public.help_categories()', 'EXECUTE') and has_function_privilege('authenticated', 'public.help_categories()', 'EXECUTE') and not has_function_privilege('anon', 'public.my_acknowledge_rule(uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.admin_rule_publish(uuid,timestamptz,integer,text)', 'EXECUTE'), 'S11. only signed-in users execute the Phase 09 RPCs');
select ok(not has_function_privilege('authenticated', 'private.rule_notify(uuid,uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'private.rule_effective_version(uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'private.content_is_safe(text)', 'EXECUTE'), 'S12. the private helpers cannot be called by browsers');
select ok((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and (p.proname like 'admin\_guide%' or p.proname like 'admin\_rule%' or p.proname like 'my\_rule%' or p.proname in ('my_rules_overview', 'my_acknowledge_rule')) and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))) = 0, 'S13. every Phase 09 SECURITY DEFINER function pins search_path');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('help_categories','help_guides_list','help_guide_get','help_faq') and not p.prosecdef), 4::bigint, 'S14. the Help Center read RPCs are SECURITY INVOKER (RLS applies)');
select ok(private.content_is_safe('Plain **text** with a [link](https://example.com/a) and `code`.') and not private.content_is_safe('x <script>alert(1)</script>') and not private.content_is_safe('[a](javascript:alert(1))') and not private.content_is_safe('[a]( JavaScript:alert(1))') and not private.content_is_safe('[a](data:text/html;base64,AAAA)') and not private.content_is_safe('<img src=x onerror=alert(1)>') and private.content_is_safe('Account data: your balance is shown on the wallet page'), 'S15. the content safety function rejects scripts, raw tags and unsafe link schemes but not ordinary words');

-- ---- C. categories ---------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select set_config('p9.cat_pub', (public.admin_guide_category_save(null, 'Getting started', 'getting-started', 'First steps on AL Task', 1, true) ->> 'id'), true)$$, 'C1. an admin creates a published category');
select lives_ok($$select set_config('p9.cat_hidden', (public.admin_guide_category_save(null, 'Hidden category', 'hidden-category', null, 99, false) ->> 'id'), true)$$, 'C2. ... and an unpublished one');
select lives_ok($$select set_config('p9.cat_faq', (public.admin_guide_category_save(null, 'FAQ', 'faq', 'Common questions', 5, true) ->> 'id'), true)$$, 'C3. ... and a FAQ category');
select throws_ok($$select public.admin_guide_category_save(null, 'Dup', 'getting-started', null, 1, true)$$, '23505', 'category_taken', 'C4. a duplicate slug is refused');
select throws_ok($$select public.admin_guide_category_save(null, 'Bad slug', 'Bad Slug!', null, 1, true)$$, '23514', 'invalid_slug', 'C5. an invalid slug is refused');
select throws_ok($$select public.admin_guide_category_save(null, 'x', 'ok-slug', null, 1, true)$$, '23514', 'invalid_name', 'C6. a one-letter name is refused');
select throws_ok($$select public.admin_guide_category_save(null, '<script>alert(1)</script>', 'ok-slug', null, 1, true)$$, '23514', 'invalid_name', 'C7. an unsafe name is refused');
select is((public.admin_guide_category_save(current_setting('p9.cat_pub')::uuid, 'Getting started', 'getting-started', 'First steps on AL Task', 2, true) ->> 'published')::boolean, true, 'C8. a category can be edited');
-- viewer / editor / support / worker are refused where they lack the permission
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$select public.admin_guide_category_save(null, 'Nope', 'nope', null, 1, true)$$, '42501', null, 'C9. a viewer cannot create a category');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'A guide title', 'a-guide', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '42501', null, 'C10. a viewer cannot create a guide');
select is(jsonb_array_length(public.admin_guide_category_list()), 3, 'C11. a viewer can list the categories');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'A guide title', 'a-guide', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '42501', null, 'C12. support_admin cannot create guides (no guides.create)');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000006","role":"authenticated","permissions":["guides.manage","guides.publish"],"app_metadata":{"role":"super_admin"}}', true);
select throws_ok($$select public.admin_guide_list()$$, '42501', null, 'C13. forged permission claims in the token do nothing');
select throws_ok($$select public.admin_rule_publish(gen_random_uuid(), null, null, , 'Recorded for Phase 09 regression coverage')$$, '42501', null, 'C14. ... also for rule publication');
reset role;
set local role anon;
select throws_ok($$select public.help_categories()$$, '42501', null, 'C15. an anonymous visitor cannot call the Help Center RPCs');
select throws_ok($$select public.my_rules_overview()$$, '42501', null, 'C16. ... nor the Rules RPCs');
reset role;

-- ---- G. guide lifecycle ----------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select set_config('p9.g1', (public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide', 'getting-started-guide', 'How to begin using AL Task as a new user.', 'guide', 'all', E'## Welcome\n\nFollow these steps. See the [Account page](/account) or [AL Task](https://example.com/info).', 'first draft') ->> 'id'), true)$$, 'G1. an admin creates a guide draft');
select is((select status || '|' || is_published::text || '|' || revision::text from public.guides where id = current_setting('p9.g1')::uuid), 'draft|false|1', 'G2. it starts as an unpublished draft');
select is((select count(*) || '|' || min(status) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), '1|draft', 'G3. and has one draft version');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Second guide title', 'getting-started-guide', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '23505', 'slug_taken', 'G4. a duplicate slug is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Second guide title', 'Bad Slug', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '23514', 'invalid_slug', 'G5. an invalid slug is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'ab', 'x-guide', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '23514', 'invalid_title', 'G6. a too-short title is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'short', 'guide', 'all', 'Some content that is long enough.', '')$$, '23514', 'invalid_summary', 'G7. a guide needs a useful summary');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'A summary that is long enough', 'guide', 'all', 'tiny', '')$$, '23514', 'invalid_content', 'G8. too little content is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'A summary that is long enough', 'guide', 'all', 'Click [here](javascript:alert(1)) now please.', '')$$, '23514', 'unsafe_content', 'G9. a javascript: link is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'A summary that is long enough', 'guide', 'all', 'Hello <script>alert(1)</script> world text.', '')$$, '23514', 'unsafe_content', 'G10. a script tag is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'A summary that is long enough', 'weird', 'all', 'Some content that is long enough.', '')$$, '23514', 'invalid_kind', 'G11. an unknown kind is refused');
select throws_ok($$select public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Valid title', 'x-guide', 'A summary that is long enough', 'guide', 'staff', 'Some content that is long enough.', '')$$, '23514', 'invalid_audience', 'G12. an unknown audience is refused');
select throws_ok($$select public.admin_guide_save(null, gen_random_uuid(), 'Valid title', 'x-guide', 'A summary that is long enough', 'guide', 'all', 'Some content that is long enough.', '')$$, '23514', 'invalid_category', 'G13. an unknown category is refused');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select lives_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide', 'getting-started-guide', 'How to begin using AL Task as a new user.', 'guide', 'all', E'## Welcome\n\nFollow these steps, edited by the editor.', 'editor edit')$$, 'G14. an editor (guides.edit) can edit the draft');
select throws_ok($$select public.admin_guide_publish(current_setting('p9.g1')::uuid)$$, '42501', null, 'G15. ... but cannot publish it');
select throws_ok($$select public.admin_guide_archive(current_setting('p9.g1')::uuid)$$, '42501', null, 'G16. ... nor archive it');
select throws_ok($$select public.admin_guide_category_save(null, 'Nope', 'nope', null, 1, true)$$, '42501', null, 'G17. ... nor manage categories');
select is((select count(*) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), 1::bigint, 'G18. editing an unpublished draft updates the same draft (still one version)');
select throws_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide', 'getting-started-guide', 'How to begin using AL Task as a new user.', 'guide', 'all', 'Stale write with enough text.', '', 99)$$, '40001', 'guide_changed', 'G19. a stale revision is refused (optimistic check)');

-- drafts are invisible to ordinary users
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((public.help_guides_list(null, null, null, 12, 0) ->> 'total')::int, 0, 'G20. a draft is not in the guide list');
select is(public.help_guide_get('getting-started-guide'), null::jsonb, 'G21. a draft cannot be opened by slug');
select is((select count(*) from public.guides), 0::bigint, 'G22. a direct table read returns no draft');
select is((select count(*) from public.guide_versions), 0::bigint, 'G23. a direct read of guide_versions returns nothing');
select throws_ok($$select public.admin_guide_get(current_setting('p9.g1')::uuid)$$, '42501', null, 'G24. a user cannot call the admin read RPC');
select throws_ok($$update public.guides set title = 'hacked'$$, '42501', null, 'G25. a user cannot update guides');
select throws_ok($$insert into public.guides (category_id, title, slug, content) values (current_setting('p9.cat_pub')::uuid, 'x', 'x', 'y')$$, '42501', null, 'G26. a user cannot insert guides');
reset role;

-- publish
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, (select id from public.guide_categories where slug = 'hidden-category'), 'Getting Started Guide', 'getting-started-guide', 'How to begin using AL Task as a new user.', 'guide', 'all', E'## Welcome\n\nFollow these steps.', 'move to hidden category')$$, 'G27. the draft can point at an unpublished category');
select throws_ok($$select public.admin_guide_publish(current_setting('p9.g1')::uuid)$$, '23514', 'category_not_published', 'G28. publishing into an unpublished category is refused');
select lives_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide', 'getting-started-guide', 'How to begin using AL Task as a new user.', 'guide', 'all', E'## Welcome\n\nFollow these steps. Version one body.', 'ready')$$, 'G29. back to the published category');
select is((public.admin_guide_publish(current_setting('p9.g1')::uuid) ->> 'already')::boolean, false, 'G30. the draft is published');
select is((select status || '|' || is_published::text || '|' || (published_at is not null)::text || '|' || (published_version_id is not null)::text from public.guides where id = current_setting('p9.g1')::uuid), 'published|true|true|true', 'G31. status, flag, publish date and version pointer are set');
select is((public.admin_guide_publish(current_setting('p9.g1')::uuid) ->> 'already')::boolean, true, 'G32. publishing again is a harmless no-op');
select is((select count(*) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), 1::bigint, 'G33. ... and creates no extra version');
reset role;
select is((select count(*) from public.admin_activity_logs where action = 'guide_publish' and target_entity_id = current_setting('p9.g1')), 1::bigint, 'G34. publication is audited once');
select is((select count(*) from public.admin_activity_logs where action = 'guide_create' and admin_user_id = '90000000-0000-0000-0000-000000000001'), 1::bigint, 'G35. creation is audited with the admin id');
reset role;

-- the user can now read it
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((public.help_guides_list(null, null, null, 12, 0) ->> 'total')::int, 1, 'G36. the published guide is listed');
select is(public.help_guide_get('getting-started-guide') ->> 'title', 'Getting Started Guide', 'G37. and opens by slug');
select ok((public.help_guide_get('getting-started-guide') ->> 'publishedAt') is not null and (public.help_guide_get('getting-started-guide') ->> 'updatedAt') is not null and (public.help_guide_get('getting-started-guide') ->> 'version')::int = 1, 'G38. publication date, updated date and version are returned');
select is(public.help_guide_get('Not A Slug!'), null::jsonb, 'G39. a malformed slug returns nothing instead of an error');
select is(public.help_guide_get('does-not-exist'), null::jsonb, 'G40. an unknown slug returns nothing');
select is((select count(*) from public.guides), 1::bigint, 'G41. a direct read sees the published guide only');
select is((select count(*) from public.guide_versions), 0::bigint, 'G42. versions stay admin-only');
reset role;
-- ---- V. editing a published guide keeps the published version -------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide v2', 'ignored-slug', 'How to begin using AL Task as a new user (updated).', 'guide', 'all', E'## Welcome\n\nVersion TWO body.', 'second revision')$$, 'V1. editing a published guide creates a draft version');
select is((select count(*) || '|' || string_agg(status, ',' order by version_number) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), '2|published,draft', 'V2. history now holds v1 published and v2 draft');
select is((select slug from public.guides where id = current_setting('p9.g1')::uuid), 'getting-started-guide', 'V3. the slug of a published guide cannot change');
select is((select title from public.guides where id = current_setting('p9.g1')::uuid), 'Getting Started Guide', 'V4. the live (published) title is untouched by the draft');
select ok(position('Version TWO' in (select content from public.guides where id = current_setting('p9.g1')::uuid)) = 0, 'V5. the live content is untouched by the draft');
select ok((public.admin_guide_get(current_setting('p9.g1')::uuid) -> 'draft' ->> 'title') = 'Getting Started Guide v2' and (public.admin_guide_get(current_setting('p9.g1')::uuid) -> 'published' ->> 'title') = 'Getting Started Guide', 'V6. the admin view returns both the draft and the published version');
select throws_ok($$select public.admin_guide_restore_version(current_setting('p9.g1')::uuid, (select id from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and version_number = 1))$$, '23001', 'draft_exists', 'V7. restoring an old version over an open draft is refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is(public.help_guide_get('getting-started-guide') ->> 'title', 'Getting Started Guide', 'V8. users still read the published version while a draft exists');
select ok(position('Version TWO' in (public.help_guide_get('getting-started-guide') ->> 'content')) = 0, 'V9. ... including its content');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.admin_guide_discard_draft(current_setting('p9.g1')::uuid)$$, 'V10. the draft of a published guide can be discarded');
select is((select string_agg(status, ',' order by version_number) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), 'published,discarded', 'V11. the discarded draft stays on record');
select lives_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide v2', 'x', 'How to begin using AL Task as a new user (updated).', 'guide', 'all', E'## Welcome\n\nVersion TWO body.', 'second revision again')$$, 'V12. a new draft is possible after discarding (version 3)');
select is((public.admin_guide_publish(current_setting('p9.g1')::uuid) ->> 'version')::int, 3, 'V13. publishing creates version 3');
select is((select title from public.guides where id = current_setting('p9.g1')::uuid), 'Getting Started Guide v2', 'V14. the live title is the new one');
select is((select count(*) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and status = 'published'), 2::bigint, 'V15. two published versions are preserved');
select is((select content from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and version_number = 1), E'## Welcome\n\nFollow these steps. Version one body.', 'V16. version 1 still holds its original content');
select is((select last_published_at > published_at or last_published_at = published_at from public.guides where id = current_setting('p9.g1')::uuid), true, 'V17. the first publication date is kept and the last update date moves');
select lives_ok($$select public.admin_guide_restore_version(current_setting('p9.g1')::uuid, (select id from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and version_number = 1))$$, 'V18. version 1 can be restored into a new draft');
select is((select title || '|' || version_number from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and status = 'draft'), 'Getting Started Guide|4', 'V19. the draft is version 4 with the old content');
select throws_ok($$select public.admin_guide_restore_version(current_setting('p9.g1')::uuid, (select id from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and status = 'draft'))$$, 'P0002', 'version_not_found', 'V20. only published versions can be restored');
select lives_ok($$select public.admin_guide_discard_draft(current_setting('p9.g1')::uuid)$$, 'V21. discard the restored draft again');
reset role;
-- immutability (even for the table owner)
select throws_ok($$update public.guide_versions set content = 'rewritten history' where guide_id = current_setting('p9.g1')::uuid and version_number = 1$$, '23001', 'guide_version_immutable', 'V22. a published version cannot be rewritten');
select throws_ok($$update public.guide_versions set status = 'draft' where guide_id = current_setting('p9.g1')::uuid and version_number = 1$$, '23001', 'guide_version_immutable', 'V23. ... nor turned back into a draft');
select throws_ok($$delete from public.guide_versions where guide_id = current_setting('p9.g1')::uuid$$, '23001', null, 'V24. versions cannot be deleted');
select throws_ok($$delete from public.guides where id = current_setting('p9.g1')::uuid$$, '23503', null, 'V25. a guide with history cannot be deleted');
select throws_ok($$insert into public.guide_versions (guide_id, version_number, status, title, content, category_id) values (current_setting('p9.g1')::uuid, 9, 'draft', 'Bad', '<script>alert(1)</script> text here', current_setting('p9.cat_pub')::uuid)$$, '23514', null, 'V26. the table itself refuses unsafe content');
select throws_ok($$insert into public.guide_versions (guide_id, version_number, status, title, content, category_id) values (current_setting('p9.g1')::uuid, 9, 'draft', 'Second draft', 'a perfectly fine body', current_setting('p9.cat_pub')::uuid), (current_setting('p9.g1')::uuid, 10, 'draft', 'Third draft', 'another fine body', current_setting('p9.cat_pub')::uuid)$$, '23505', null, 'V27. only one open draft per guide can exist');

-- ---- A. archive / restore ----------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_guide_archive(current_setting('p9.g1')::uuid) ->> 'status'), 'archived', 'A1. a guide can be archived');
select is((select status || '|' || is_published::text || '|' || (archived_at is not null)::text from public.guides where id = current_setting('p9.g1')::uuid), 'archived|false|true', 'A2. archive hides it and records the date');
select is((select count(*) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid), 4::bigint, 'A3. archiving keeps every version record');
select is((public.admin_guide_archive(current_setting('p9.g1')::uuid) ->> 'already')::boolean, true, 'A4. archiving twice is harmless');
select throws_ok($$select public.admin_guide_save(current_setting('p9.g1')::uuid, current_setting('p9.cat_pub')::uuid, 'Getting Started Guide', 'x', 'How to begin using AL Task as a new user.', 'guide', 'all', 'Body that is long enough.', '')$$, '23001', 'guide_archived', 'A5. an archived guide cannot be edited');
select throws_ok($$select public.admin_guide_publish(current_setting('p9.g1')::uuid)$$, '23001', 'guide_archived', 'A6. ... nor published');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((public.help_guides_list(null, null, null, 12, 0) ->> 'total')::int, 0, 'A7. users no longer see it');
select is(public.help_guide_get('getting-started-guide'), null::jsonb, 'A8. ... or open it');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok($$select public.admin_guide_restore(current_setting('p9.g1')::uuid)$$, '42501', null, 'A9. restoring needs guides.archive');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_guide_restore(current_setting('p9.g1')::uuid) ->> 'status'), 'draft', 'A10. restoring returns it as a draft, not published');
select is((select count(*) from public.guide_versions where guide_id = current_setting('p9.g1')::uuid and status = 'draft'), 1::bigint, 'A11. a draft copy of the latest published content is created');
select throws_ok($$select public.admin_guide_restore(current_setting('p9.g1')::uuid)$$, '23001', 'guide_not_archived', 'A12. only archived guides can be restored');
select is((public.admin_guide_publish(current_setting('p9.g1')::uuid) ->> 'status'), 'published', 'A13. it is published again explicitly');
reset role;
select is((select count(*) from public.admin_activity_logs where action in ('guide_archive', 'guide_restore', 'guide_restore_version', 'guide_discard_draft', 'guide_edit')), 10::bigint, 'A14. archive, restore, version restore, discards and edits are audited');
-- ---- U. audience, FAQ, categories, search ----------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select set_config('p9.g_w', (public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Worker Guide', 'worker-guide', 'What workers do on AL Task and how tasks flow.', 'guide', 'worker', E'Workers pick verified-network tasks.\n\n100% of searches with the percent sign % and under_score _ must be literal.', 'worker guide') ->> 'id'), true)$$, 'U1. a worker-only guide is created');
select lives_ok($$select set_config('p9.g_a', (public.admin_guide_save(null, current_setting('p9.cat_pub')::uuid, 'Advertiser Guide', 'advertiser-guide', 'What advertisers do on AL Task and how campaigns work.', 'guide', 'advertiser', 'Advertisers launch campaigns after choosing a network and a service.', 'advertiser guide') ->> 'id'), true)$$, 'U2. an advertiser-only guide is created');
select lives_ok($$select set_config('p9.g_faq', (public.admin_guide_save(null, (select id from public.guide_categories where slug = 'faq'), 'How do I reset my password?', 'how-do-i-reset-my-password', '', 'faq', 'all', 'Use the reset link on the sign-in page.', 'faq') ->> 'id'), true)$$, 'U3. a FAQ entry (kind faq, no summary needed) is created');
select lives_ok($$select public.admin_guide_publish(current_setting('p9.g_w')::uuid)$$, 'U4. publish the worker guide');
select lives_ok($$select public.admin_guide_publish(current_setting('p9.g_a')::uuid)$$, 'U5. publish the advertiser guide');
select lives_ok($$select public.admin_guide_publish(current_setting('p9.g_faq')::uuid)$$, 'U6. publish the FAQ entry');
select lives_ok($$select set_config('p9.g_hid', (public.admin_guide_save(null, (select id from public.guide_categories where slug = 'hidden-category'), 'Guide in hidden category', 'hidden-cat-guide', 'This guide sits inside an unpublished category.', 'guide', 'all', 'Secret body text for hidden category guide.', '') ->> 'id'), true)$$, 'U7. a guide in an unpublished category is created');
select lives_ok($$select public.admin_guide_category_save((select id from public.guide_categories where slug = 'hidden-category'), 'Hidden category', 'hidden-category', null, 99, true)$$, 'U8. the category is briefly published so the guide can be published');
select lives_ok($$select public.admin_guide_publish(current_setting('p9.g_hid')::uuid)$$, 'U9. publish the guide');
select lives_ok($$select public.admin_guide_category_save((select id from public.guide_categories where slug = 'hidden-category'), 'Hidden category', 'hidden-category', null, 99, false)$$, 'U10. and the category is unpublished again');
reset role;

-- worker-only user
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
select is((select string_agg(x ->> 'slug', ',' order by x ->> 'slug') from jsonb_array_elements(public.help_guides_list(null, null, 'guide', 30, 0) -> 'items') x), 'getting-started-guide,worker-guide', 'U11. a worker sees "all" and worker guides only (no advertiser guide, no hidden category)');
select is(public.help_guide_get('advertiser-guide'), null::jsonb, 'U12. a worker cannot open the advertiser guide');
select is(public.help_guide_get('hidden-cat-guide'), null::jsonb, 'U13. a guide in an unpublished category cannot be opened');
select is((select count(*) from public.guides where slug = 'hidden-cat-guide'), 0::bigint, 'U14. ... nor read directly');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
select is((select string_agg(x ->> 'slug', ',' order by x ->> 'slug') from jsonb_array_elements(public.help_guides_list(null, null, 'guide', 30, 0) -> 'items') x), 'advertiser-guide,getting-started-guide', 'U15. an advertiser sees "all" and advertiser guides');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((select count(*) from jsonb_array_elements(public.help_guides_list(null, null, 'guide', 30, 0) -> 'items')), 3::bigint, 'U16. a user with both roles sees all three guides');
select is((select count(*) from jsonb_array_elements(public.help_faq())), 1::bigint, 'U17. the FAQ list returns the published FAQ entry');
select is(public.help_faq() -> 0 ->> 'question', 'How do I reset my password?', 'U18. ... with question and answer');
select is((public.help_guides_list(null, null, 'guide', 30, 0) ->> 'total')::int, 3, 'U19. FAQ entries are not mixed into the guide list');
select is((public.help_guides_list(null, null, 'faq', 30, 0) ->> 'total')::int, 1, 'U20. the kind filter returns FAQ entries');

-- search
select is((public.help_guides_list('worker', null, 'guide', 30, 0) ->> 'total')::int, 1, 'U21. a title word finds the guide');
select is((public.help_guides_list('VERIFIED-NETWORK', null, 'guide', 30, 0) ->> 'total')::int, 1, 'U22. a content word matches case-insensitively');
select is((public.help_guides_list('workers tasks', null, 'guide', 30, 0) ->> 'total')::int, 1, 'U23. every term must match (AND)');
select is((public.help_guides_list('workers zzzznomatch', null, 'guide', 30, 0) ->> 'total')::int, 0, 'U24. one missing term means no match');
select is((public.help_guides_list('%', null, 'guide', 30, 0) ->> 'total')::int, 1, 'U25. a percent sign is a literal (only the guide containing one matches)');
select is((public.help_guides_list('under_score', null, 'guide', 30, 0) ->> 'total')::int, 1, 'U26. an underscore is a literal');
select is((public.help_guides_list('u_der', null, 'guide', 30, 0) ->> 'total')::int, 0, 'U27. ... not a single-character wildcard');
select is((public.help_guides_list('''; drop table public.guides; --', null, 'guide', 30, 0) ->> 'total')::int, 0, 'U28. an injection-style query is just text');
select is((select count(*) from public.guides), 4::bigint, 'U29. ... and the table is intact');
select is((public.help_guides_list(repeat('a', 5000), null, 'guide', 30, 0) ->> 'total')::int, 0, 'U30. an oversized query is truncated, not an error');
select is((public.help_guides_list('', null, 'guide', 30, 0) ->> 'total')::int, 3, 'U31. an empty query lists everything');
select is((public.help_guides_list(null, null, 'guide', 2, 0) ->> 'hasNext')::boolean, true, 'U32. pagination reports a next page');
select is((select count(*) from jsonb_array_elements(public.help_guides_list(null, null, 'guide', 2, 2) -> 'items')), 1::bigint, 'U33. the second page holds the remainder');
select is((public.help_guides_list(null, null, 'guide', 9999, -5) -> 'items' -> 0) is not null, true, 'U34. page size and offset are clamped');
select is((public.help_guides_list(null, 'getting-started', 'guide', 30, 0) ->> 'total')::int, 3, 'U35. the category filter works');
select is((public.help_guides_list(null, 'faq', 'guide', 30, 0) ->> 'total')::int, 0, 'U36. a category without guides returns an empty list');
select throws_ok($$select public.help_guides_list(null, 'Bad Category!', null, 10, 0)$$, '23514', 'invalid_filter', 'U37. a malformed category slug is refused');
select throws_ok($$select public.help_guides_list(null, null, 'bogus', 10, 0)$$, '23514', 'invalid_filter', 'U38. an unknown kind is refused');
select is((select count(*) from jsonb_array_elements(public.help_categories())), 2::bigint, 'U39. only published categories are listed');
select is((select (x ->> 'guide_count')::int from jsonb_array_elements(public.help_categories()) x where x ->> 'slug' = 'getting-started'), 3, 'U40. category counts include only guides the caller can see');
select is((select (x ->> 'faq_count')::int from jsonb_array_elements(public.help_categories()) x where x ->> 'slug' = 'faq'), 1, 'U41. ... and FAQ entries are counted separately');
select ok(jsonb_array_length(public.help_guide_get('getting-started-guide') -> 'related') = 2, 'U42. related guides come from the same category');
select ok(not exists (select 1 from jsonb_array_elements(public.help_guide_get('getting-started-guide') -> 'related') r where r ->> 'slug' = 'getting-started-guide'), 'U43. ... and never the guide itself');
reset role;
-- ---- R. rules: drafts, publication, notification -----------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', 'Rule body text that is long enough to save.', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '42501', null, 'R1. a viewer cannot create rules');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok($$select public.admin_rule_save(null, 'Bad Slug', 'AL Task Rules', 'Rule body text that is long enough to save.', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'invalid_slug', 'R2. an invalid rule slug is refused');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'ab', 'Rule body text that is long enough to save.', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'invalid_title', 'R3. a short title is refused');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', 'too short', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'invalid_content', 'R4. very short content is refused');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', 'Body with <script>alert(1)</script> inside it.', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'unsafe_content', 'R5. unsafe rule content is refused');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', 'Rule body text that is long enough to save.', repeat('x', 501), true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'invalid_change_summary', 'R6. an over-long change summary is refused');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', 'Rule body text that is long enough to save.', 'first', true, now() + interval '400 days', null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'effective_too_far', 'R7. an effective date more than a year ahead is refused');
select lives_ok($$select set_config('p9.r1', (public.admin_rule_save(null, 'al-task-rules', 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.', 'Initial rules', true, null, null, 'Recorded for Phase 09 regression coverage') ->> 'ruleId'), true)$$, 'R8. an editor creates a rule set with a first draft');
select lives_ok($$select set_config('p9.rv1', (select id::text from public.platform_rule_versions where rule_id = current_setting('p9.r1')::uuid and version_number = 1), true)$$, 'R9. version 1 exists');
select throws_ok($$select public.admin_rule_save(null, 'al-task-rules', 'Other', 'Rule body text that is long enough to save.', 'first', true, null, null, 'Recorded for Phase 09 regression coverage')$$, '23505', 'slug_taken', 'R10. a duplicate rule slug is refused');
select lives_ok($$select public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.\n3. Follow task instructions.', 'Initial rules', true, null, 1, , 'Recorded for Phase 09 regression coverage')$$, 'R11. the draft is edited in place');
select is((select count(*) || '|' || max(revision) from public.platform_rule_versions where rule_id = current_setting('p9.r1')::uuid), '1|2', 'R12. still one version, revision 2');
select throws_ok($$select public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', 'Stale write with enough content here.', 'x', true, null, 1, , 'Recorded for Phase 09 regression coverage')$$, '40001', 'rule_changed', 'R13. a stale revision is refused');
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv1')::uuid, null, null, 'Recorded for Phase 09 regression coverage')$$, '42501', null, 'R14. an editor cannot publish');
reset role;

-- drafts invisible to users
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is(public.my_rules_overview(), '{"rules": [], "pendingCount": 0}'::jsonb, 'R15. a draft rule does not appear in the Rules overview');
select is(public.my_rule_version_get(current_setting('p9.rv1')::uuid), null::jsonb, 'R16. a draft version cannot be opened by id');
select is((select count(*) from public.platform_rule_versions), 0::bigint, 'R17. a direct read returns no draft version');
select is((public.my_rule_history(null, 20, 0) ->> 'total')::int, 0, 'R18. a draft is not in the history');
select throws_ok($$select public.my_acknowledge_rule(current_setting('p9.rv1')::uuid)$$, 'P0002', 'rule_version_not_found', 'R19. a draft cannot be acknowledged');
select throws_ok($$select public.admin_rule_get(current_setting('p9.r1')::uuid)$$, '42501', null, 'R20. users cannot call the admin read');
reset role;
select is((select count(*) from public.announcements where source_rule_version_id is not null), 0::bigint, 'R21. saving a draft creates no notification');

-- publish version 1 (important)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_rule_publish(current_setting('p9.rv1')::uuid, null, null, 'Recorded for Phase 09 regression coverage') ->> 'already')::boolean, false, 'R22. an admin publishes version 1');
select ok((select effective_at <= now() and published_at is not null and status = 'published' and is_published and published_by = '90000000-0000-0000-0000-000000000001' from public.platform_rule_versions where id = current_setting('p9.rv1')::uuid), 'R23. publication info and effective date are stored');
select is((select published_version_id::text from public.platform_rules where id = current_setting('p9.r1')::uuid), current_setting('p9.rv1'), 'R24. the Phase 02 pointer follows');
select is((public.admin_rule_publish(current_setting('p9.rv1')::uuid, null, null, 'Recorded for Phase 09 regression coverage') ->> 'already')::boolean, true, 'R25. publishing the same version again is a no-op');
reset role;
select is((select count(*) from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid), 1::bigint, 'R26. exactly one announcement exists for the important version');
select is((select link_destination || '|' || is_important::text || '|' || target_all::text from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid), '/account/rules/' || current_setting('p9.rv1') || '|true|true', 'R27. it links to the exact version and targets all users');
select is((select count(*) from public.announcement_events e join public.announcements a on a.id = e.announcement_id where a.source_rule_version_id = current_setting('p9.rv1')::uuid and e.event_type = 'created'), 1::bigint, 'R28. the creation is recorded in the announcement audit');
select is((select count(*) from public.admin_activity_logs where action = 'rule_publish' and target_entity_id = current_setting('p9.rv1')), 1::bigint, 'R29. the rule publication is in the admin activity log');
-- the Phase 08 scheduler (service role) and then the batch function finish the delivery
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok((public.service_process_announcements(200, 5) ->> 'processed')::int >= 1, 'R30. the Phase 08 scheduler picks the rule announcement up');
reset role;
do $$ declare a uuid; begin select id into a from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid;
  for i in 1..6 loop perform private.announcement_process_batch(a, 200); end loop; end $$;
select is((select status from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid), 'published', 'R31. the delivery finishes');
select is((select count(*) from public.notifications where destination = '/account/rules/' || current_setting('p9.rv1')), (select count(*) from public.profiles where account_status in ('active', 'restricted') and id <> '90000000-0000-0000-0000-000000000009'), 'R32. every eligible user got one notification (suspended users and the user who turned the category off did not)');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.source_rule_version_id = current_setting('p9.rv1')::uuid and d.state = 'skipped_preference' and d.user_id = '90000000-0000-0000-0000-000000000009'), 1::bigint, 'R33. the preference of user B was respected (skipped, no notification)');
select is((select count(*) from public.notifications where user_id = '90000000-0000-0000-0000-000000000010' and destination like '/account/rules/%'), 0::bigint, 'R34. the suspended user got no rule notification');
select is((select category || '|' || notification_type::text from public.notifications where user_id = '90000000-0000-0000-0000-000000000008' and destination like '/account/rules/%'), 'announcements|announcement', 'R35. the notification uses the existing announcements category');
select is((select metadata ->> 'ruleVersionId' from public.notifications where user_id = '90000000-0000-0000-0000-000000000008' and destination like '/account/rules/%'), current_setting('p9.rv1'), 'R36. the notification metadata carries the rule version id');
-- repeated publish requests cannot duplicate anything
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_rule_publish(current_setting('p9.rv1')::uuid, null, null, 'Recorded for Phase 09 regression coverage') ->> 'announcementId') is not null, true, 'R37. a repeated publish reports the existing announcement');
reset role;
do $$ declare a uuid; begin select id into a from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid;
  for i in 1..3 loop perform private.announcement_process_batch(a, 200); end loop; end $$;
select is((select count(*) from public.announcements where source_rule_version_id = current_setting('p9.rv1')::uuid), 1::bigint, 'R38. still one announcement');
select is((select count(*) from public.notifications where destination = '/account/rules/' || current_setting('p9.rv1')), (select count(*) from public.profiles where account_status in ('active', 'restricted') and id <> '90000000-0000-0000-0000-000000000009'), 'R39. and no duplicate notification');
select throws_ok($$insert into public.announcements (title, body, target_all, status, source_rule_version_id, created_by) values ('dup', 'dup body', true, 'draft', current_setting('p9.rv1')::uuid, '90000000-0000-0000-0000-000000000001')$$, '23505', null, 'R40. the database allows one announcement per rule version');
select throws_ok($$insert into public.announcements (title, body, target_all, status, link_destination, created_by) values ('x', 'body text', true, 'draft', 'https://evil.example/x', '90000000-0000-0000-0000-000000000001')$$, '23514', null, 'R41. an announcement link must be a safe internal path');
select throws_ok($$insert into public.announcements (title, body, target_all, status, link_destination, created_by) values ('x', 'body text', true, 'draft', '/account/../admin', '90000000-0000-0000-0000-000000000001')$$, '23514', null, 'R42. ... without path traversal');
-- ---- W. versions, effective dates, acknowledgements ---------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$select public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.\n3. Follow task instructions.', 'x', false, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'invalid_change_summary', 'W1. the first draft of a new revision needs a change summary of at least three characters');
select lives_ok($$select set_config('p9.rv2', (public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.\n3. Follow task instructions.', 'No real change', false, null, null, 'Recorded for Phase 09 regression coverage') ->> 'versionId'), true)$$, 'W2. a second draft (version 2) is created');
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv2')::uuid, null, null, 'Recorded for Phase 09 regression coverage')$$, '23001', 'no_changes', 'W3. a revision identical to the published one is refused');
select lives_ok($$select public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.\n3. Follow task instructions.\n4. New rule four.', 'Added rule four', false, now() - interval '2 days', null, 'Recorded for Phase 09 regression coverage')$$, 'W4. the draft gets a real change');
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv2')::uuid, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'effective_in_past', 'W5. an effective date in the past is refused');
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv2')::uuid, now() + interval '400 days', null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'effective_too_far', 'W6. ... and one too far ahead');
select is((public.admin_rule_publish(current_setting('p9.rv2')::uuid, now() + interval '7 days', null, 'Recorded for Phase 09 regression coverage') ->> 'already')::boolean, false, 'W7. version 2 is published with a FUTURE effective date');
reset role;
select is((select count(*) from public.announcements where source_rule_version_id = current_setting('p9.rv2')::uuid), 0::bigint, 'W8. a non-important version sends no notification');
select is((select string_agg(status, ',' order by version_number) from public.platform_rule_versions where rule_id = current_setting('p9.r1')::uuid), 'published,published', 'W9. both versions are preserved');
select ok((select content like '%3. Follow task instructions.' from public.platform_rule_versions where id = current_setting('p9.rv1')::uuid), 'W10. version 1 content is unchanged');
select is((select published_version_id::text from public.platform_rules where id = current_setting('p9.r1')::uuid) = current_setting('p9.rv1'), false, 'W11. the Phase 02 pointer moved to the newest published version');
select is(private.rule_effective_version(current_setting('p9.r1')::uuid)::text, current_setting('p9.rv1'), 'W12. ... but the EFFECTIVE version is still version 1 (version 2 is in the future)');
select is(private.rule_upcoming_version(current_setting('p9.r1')::uuid)::text, current_setting('p9.rv2'), 'W13. version 2 is the upcoming one');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is(public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'versionNumber', '1', 'W14. the user sees version 1 as the current rules');
select is(public.my_rules_overview() -> 'rules' -> 0 -> 'upcoming' ->> 'versionNumber', '2', 'W15. ... and version 2 as upcoming');
select is(public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'state', 'current', 'W16. the state labels are current / upcoming');
select is(public.my_rules_overview() -> 'rules' -> 0 -> 'upcoming' ->> 'state', 'upcoming', 'W17. ... upcoming');
select is((public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'isNew')::boolean, true, 'W18. a freshly published version is flagged as new');
select is((public.my_rules_overview() ->> 'pendingCount')::int, 1, 'W19. one rule set awaits acknowledgement');
select is((public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'acknowledgedAt'), null, 'W20. nothing is auto-acknowledged');
select is((select count(*) from public.rule_acknowledgements), 0::bigint, 'W21. no acknowledgement rows exist yet');
select is((public.my_acknowledge_rule(current_setting('p9.rv1')::uuid) ->> 'alreadyAcknowledged')::boolean, false, 'W22. the user acknowledges version 1');
select is((public.my_acknowledge_rule(current_setting('p9.rv1')::uuid) ->> 'alreadyAcknowledged')::boolean, true, 'W23. a second acknowledgement is recognised, not duplicated');
select is((select count(*) from public.rule_acknowledgements where rule_version_id = current_setting('p9.rv1')::uuid), 1::bigint, 'W24. exactly one row for (user, version)');
select is((select user_id::text from public.rule_acknowledgements where rule_version_id = current_setting('p9.rv1')::uuid), '90000000-0000-0000-0000-000000000008', 'W25. the user id comes from the session');
select ok((public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'acknowledgedAt') is not null, 'W26. the current version now shows acknowledged');
select is((public.my_rules_overview() -> 'rules' -> 0 -> 'upcoming' ->> 'acknowledgedAt'), null, 'W27. acknowledging version 1 did NOT acknowledge version 2');
select is((public.my_rules_overview() ->> 'pendingCount')::int, 1, 'W28. the upcoming version still awaits acknowledgement');
select is((public.my_acknowledge_rule(current_setting('p9.rv2')::uuid) ->> 'alreadyAcknowledged')::boolean, false, 'W29. an upcoming version can be acknowledged in advance');
select is((public.my_rules_overview() ->> 'pendingCount')::int, 0, 'W30. nothing pending now');
select is((public.my_rule_acknowledgements(20, 0) ->> 'total')::int, 2, 'W31. the history lists both acknowledgements');
select is(public.my_rule_acknowledgements(20, 0) -> 'items' -> 0 ->> 'version_number', '2', 'W32. newest first');
select throws_ok($$insert into public.rule_acknowledgements (user_id, rule_id, rule_version_id) values ('90000000-0000-0000-0000-000000000008', current_setting('p9.r1')::uuid, current_setting('p9.rv1')::uuid)$$, '42501', null, 'W33. a browser cannot insert an acknowledgement directly');
select throws_ok($$update public.rule_acknowledgements set acknowledged_at = now()$$, '42501', null, 'W34. ... or change one');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
select is((select count(*) from public.rule_acknowledgements), 0::bigint, 'W35. user B cannot read user 08''s acknowledgements');
select is((public.my_rule_acknowledgements(20, 0) ->> 'total')::int, 0, 'W36. ... and has none of their own');
select is((public.my_rules_overview() -> 'rules' -> 0 -> 'current' ->> 'acknowledgedAt'), null, 'W37. user B''s status is independent');
select is((public.my_acknowledge_rule(current_setting('p9.rv1')::uuid) ->> 'alreadyAcknowledged')::boolean, false, 'W38. user B acknowledges on their own behalf');
select is((select count(*) from public.rule_acknowledgements where rule_version_id = current_setting('p9.rv1')::uuid), 1::bigint, 'W39. user B still sees only their own row');
select throws_ok($$select public.my_acknowledge_rule(gen_random_uuid())$$, 'P0002', 'rule_version_not_found', 'W40. an unknown version cannot be acknowledged');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
select throws_ok($$select public.my_acknowledge_rule(current_setting('p9.rv1')::uuid)$$, '42501', 'account_not_active', 'W41. a suspended account cannot acknowledge');
reset role;
select is((select count(*) from public.rule_acknowledgements), 3::bigint, 'W42. three acknowledgement rows in total');
select throws_ok($$update public.rule_acknowledgements set acknowledged_at = now()$$, '23001', null, 'W43. acknowledgements are append-only even for the owner');
select throws_ok($$delete from public.rule_acknowledgements$$, '23001', null, 'W44. ... and cannot be deleted');
select throws_ok($$update public.platform_rule_versions set content = 'rewritten rules text here' where id = current_setting('p9.rv1')::uuid$$, null, null, 'W45. a published rule version cannot be rewritten');
select throws_ok($$update public.platform_rule_versions set effective_at = now() - interval '9 days' where id = current_setting('p9.rv2')::uuid$$, null, null, 'W46. ... nor re-dated');
select throws_ok($$delete from public.platform_rule_versions where id = current_setting('p9.rv1')::uuid$$, null, null, 'W47. ... nor deleted');
select throws_ok($$delete from public.platform_rules where id = current_setting('p9.r1')::uuid$$, null, null, 'W48. a rule set with history cannot be deleted');

-- version 3: ordering rules and a second important notification
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$select set_config('p9.rv3', (public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\n1. Be honest about your accounts.\n2. Do not share passwords.\n3. Follow task instructions.\n4. New rule four.\n5. Rule five.', 'Added rule five', true, now() + interval '1 day', null, 'Recorded for Phase 09 regression coverage') ->> 'versionId'), true)$$, 'W49. a third draft is created');
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv3')::uuid, null, null, 'Recorded for Phase 09 regression coverage')$$, '23514', 'effective_before_previous', 'W50. a version cannot take effect before the one published before it');
select is((public.admin_rule_publish(current_setting('p9.rv3')::uuid, now() + interval '8 days', null, 'Recorded for Phase 09 regression coverage') ->> 'announcementId') is not null, true, 'W51. with a later date it publishes and the important notification is created');
reset role;
select is((select count(*) from public.announcements where source_rule_version_id is not null), 2::bigint, 'W52. one announcement per important version (1 and 3)');
select is(private.rule_upcoming_version(current_setting('p9.r1')::uuid)::text, current_setting('p9.rv2'), 'W53. the earliest upcoming version is still version 2');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((public.my_rule_history(current_setting('p9.r1')::uuid, 20, 0) ->> 'total')::int, 3, 'W54. the history lists three published versions');
select is((select string_agg(x ->> 'versionNumber' || ':' || (x ->> 'state'), ',' order by (x ->> 'versionNumber')::int) from jsonb_array_elements(public.my_rule_history(current_setting('p9.r1')::uuid, 20, 0) -> 'items') x), '1:current,2:upcoming,3:upcoming', 'W55. states per version');
select is(public.my_rule_version_get(current_setting('p9.rv2')::uuid) ->> 'previousId', current_setting('p9.rv1'), 'W56. a version links to its previous version');
select is(public.my_rule_version_get(current_setting('p9.rv2')::uuid) ->> 'nextId', current_setting('p9.rv3'), 'W57. ... and its next one');
select ok(position('4. New rule four.' in (public.my_rule_version_get(current_setting('p9.rv2')::uuid) ->> 'content')) > 0 and position('4. New rule four.' in (public.my_rule_version_get(current_setting('p9.rv1')::uuid) ->> 'content')) = 0, 'W58. every version returns its own exact content');
select is((public.my_rule_version_get(current_setting('p9.rv3')::uuid) ->> 'acknowledgedAt'), null, 'W59. version 3 shows no acknowledgement');
reset role;

-- historical data: a rule whose newer version is already effective
insert into public.platform_rules (id, slug, title) values ('90000000-0000-0000-0000-0000000000a1', 'p9-hist', 'Historic rules');
insert into public.platform_rule_versions (id, rule_id, version_number, title, content, is_published, status, published_at, effective_at) values
  ('90000000-0000-0000-0000-0000000000b1', '90000000-0000-0000-0000-0000000000a1', 1, 'Historic v1', 'Old historic rule text one.', true, 'published', now() - interval '60 days', now() - interval '30 days'),
  ('90000000-0000-0000-0000-0000000000b2', '90000000-0000-0000-0000-0000000000a1', 2, 'Historic v2', 'Current historic rule text two.', true, 'published', now() - interval '10 days', now() - interval '1 day'),
  ('90000000-0000-0000-0000-0000000000b3', '90000000-0000-0000-0000-0000000000a1', 3, 'Historic v3', 'Future historic rule text three.', true, 'published', now() - interval '1 day', now() + interval '5 days');
select throws_ok($$insert into public.platform_rule_versions (rule_id, version_number, title, content, is_published, status, published_at, effective_at) values ('90000000-0000-0000-0000-0000000000a1', 4, 'Out of order', 'Out of order rule text here.', true, 'published', now(), now() - interval '20 days')$$, '23514', 'effective_before_previous', 'H1. the database refuses an out-of-order effective date');
select throws_ok($$insert into public.platform_rule_versions (rule_id, version_number, title, content, status) values ('90000000-0000-0000-0000-0000000000a1', 4, 'Draft A', 'First draft text for rule.', 'draft'), ('90000000-0000-0000-0000-0000000000a1', 5, 'Draft B', 'Second draft text for rule.', 'draft')$$, '23505', null, 'H2. only one open draft per rule set');
select is(private.rule_effective_version('90000000-0000-0000-0000-0000000000a1')::text, '90000000-0000-0000-0000-0000000000b2', 'H3. the newest version whose date has passed is the effective one');
select is(private.rule_upcoming_version('90000000-0000-0000-0000-0000000000a1')::text, '90000000-0000-0000-0000-0000000000b3', 'H4. the future one is upcoming');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((select x -> 'current' ->> 'versionNumber' || '/' || (x -> 'upcoming' ->> 'versionNumber') from jsonb_array_elements(public.my_rules_overview() -> 'rules') x where x ->> 'slug' = 'p9-hist'), '2/3', 'H5. overview: version 2 current, version 3 upcoming');
select is((select string_agg(x ->> 'versionNumber' || ':' || (x ->> 'state'), ',' order by (x ->> 'versionNumber')::int) from jsonb_array_elements(public.my_rule_history('90000000-0000-0000-0000-0000000000a1', 20, 0) -> 'items') x), '1:superseded,2:current,3:upcoming', 'H6. version 1 is superseded');
select throws_ok($$select public.my_acknowledge_rule('90000000-0000-0000-0000-0000000000b1')$$, '23001', 'rule_version_superseded', 'H7. acknowledging a superseded version is refused (no stale acknowledgements)');
select is((public.my_acknowledge_rule('90000000-0000-0000-0000-0000000000b2') ->> 'alreadyAcknowledged')::boolean, false, 'H8. the current version can be acknowledged');
select is((select count(*) from public.rule_acknowledgements where rule_id = '90000000-0000-0000-0000-0000000000a1'), 1::bigint, 'H9. only that acknowledgement exists for the rule set');
reset role;
update public.platform_rules set is_active = false where id = '90000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
select is((select count(*) from jsonb_array_elements(public.my_rules_overview() -> 'rules') x where x ->> 'slug' = 'p9-hist'), 0::bigint, 'H10. an inactive rule set disappears for users');
select is(public.my_rule_version_get('90000000-0000-0000-0000-0000000000b2'), null::jsonb, 'H11. ... and its versions cannot be opened');
select throws_ok($$select public.my_acknowledge_rule('90000000-0000-0000-0000-0000000000b2')$$, 'P0002', 'rule_version_not_found', 'H12. ... or acknowledged');
reset role;

-- admin views, permissions, discard
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select ok((public.admin_rule_get(current_setting('p9.r1')::uuid) -> 'versions' -> 2 ->> 'acknowledgements')::int = 2, 'M1. an admin with rules.acknowledgements sees counts (version 1 has two)');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select ok((public.admin_rule_get(current_setting('p9.r1')::uuid) -> 'versions' -> 2 ->> 'acknowledgements') is null, 'M2. a viewer without that permission sees no counts');
select is(jsonb_array_length(public.admin_rule_get(current_setting('p9.r1')::uuid) -> 'versions'), 3, 'M3. ... but sees the three versions');
select ok(jsonb_array_length(public.admin_rule_list()) >= 2, 'M4. the viewer lists rule sets');
select throws_ok($$select public.admin_rule_discard_draft(gen_random_uuid(), , 'Recorded for Phase 09 regression coverage')$$, '42501', null, 'M5. the viewer cannot discard');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select lives_ok($$select set_config('p9.rv4', (public.admin_rule_save(current_setting('p9.r1')::uuid, null, 'AL Task Rules', E'## Rules\n\nA draft that will be thrown away, long enough.', 'Throwaway', false, null, null, 'Recorded for Phase 09 regression coverage') ->> 'versionId'), true)$$, 'M6. the editor saves a draft version 4');
select lives_ok($$select public.admin_rule_discard_draft(current_setting('p9.rv4')::uuid, , 'Recorded for Phase 09 regression coverage')$$, 'M7. ... and discards it');
select set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$select public.admin_rule_publish(current_setting('p9.rv4')::uuid, null, null, 'Recorded for Phase 09 regression coverage')$$, '23001', 'rule_version_not_publishable', 'M8. a discarded draft can never be published');
select is((public.admin_rule_version_get(current_setting('p9.rv4')::uuid) ->> 'status'), 'discarded', 'M9. it stays on record as discarded');
select is((select count(*) from jsonb_array_elements(public.admin_rule_get(current_setting('p9.r1')::uuid) -> 'versions') x where x ->> 'state' = 'discarded'), 1::bigint, 'M10. the admin history shows it');
reset role;
select throws_ok($$update public.platform_rule_versions set title = 'revive me' where id = current_setting('p9.rv4')::uuid$$, null, null, 'M11. a discarded version is immutable too');
select is((select count(*) from public.admin_activity_logs where action in ('rule_create', 'rule_draft_save', 'rule_publish', 'rule_draft_discard')), 10::bigint, 'M12. every rule action is audited');
select is((select count(*) from public.rule_acknowledgements where rule_version_id = current_setting('p9.rv3')::uuid), 0::bigint, 'M13. version 3 was never acknowledged by anyone');

select * from finish();
rollback;
