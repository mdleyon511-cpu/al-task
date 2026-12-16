-- Phase 09 PRECHECK — read-only. Run BEFORE applying 20261215120000_phase09_guides_rules.sql. Changes nothing; safe on any environment.
-- Every row with severity = 'blocking' must show ok = true. Rows with severity = 'info' only tell you what to look at.
select check_name, severity, ok, detail from (
  select 1 as n, 'phase 08 applied (announcement engine present)' as check_name, 'blocking' as severity,
         to_regclass('public.announcement_deliveries') is not null and to_regprocedure('private.announcement_process_batch(uuid,integer)') is not null as ok,
         'Phase 08 must be applied first' as detail
  union all select 2, 'phase 02 guide and rule tables present', 'blocking',
         to_regclass('public.guides') is not null and to_regclass('public.guide_categories') is not null and to_regclass('public.platform_rules') is not null and to_regclass('public.platform_rule_versions') is not null,
         'Phase 02 tables are extended, never recreated'
  union all select 3, 'phase 09 not yet applied (guide_versions and rule_acknowledgements absent)', 'blocking',
         to_regclass('public.guide_versions') is null and to_regclass('public.rule_acknowledgements') is null, 'if false, Phase 09 is already applied: do not run the migration again'
  union all select 4, 'guides.manage and rules.manage permissions exist', 'blocking',
         (select count(*) from public.admin_permissions where code in ('guides.manage', 'rules.manage')) = 2, 'the nine new permissions are granted only to roles that hold these two'
  union all select 5, 'existing guide titles are 3-150 characters', 'blocking',
         not exists (select 1 from public.guides where char_length(btrim(title)) not between 3 and 150), 'each existing guide becomes version 1; the version table enforces this length'
  union all select 6, 'existing guide content is 1-50000 characters', 'blocking',
         not exists (select 1 from public.guides where char_length(btrim(content)) not between 1 and 50000), 'same reason'
  union all select 7, 'existing guide title and content contain no script-capable markup', 'blocking',
         not exists (select 1 from public.guides g where g.title ~* '<\s*/?\s*(script|iframe|object|embed|style|svg|img|link|meta|form|input|button|base|math|video|audio|source|a|html|body|head)(\s|/|>|$)'
                                                      or g.content ~* '<\s*/?\s*(script|iframe|object|embed|style|svg|img|link|meta|form|input|button|base|math|video|audio|source|a|html|body|head)(\s|/|>|$)'
                                                      or g.title ~* '\]\(\s*(javascript|vbscript|data|file)\s*:' or g.content ~* '\]\(\s*(javascript|vbscript|data|file)\s*:'
                                                      or g.title ~ '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]' or g.content ~ '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]'),
         'edit or remove those guides first; the migration will not weaken its safety rule'
  union all select 8, 'existing guide slugs are at most 80 characters', 'blocking', not exists (select 1 from public.guides where char_length(slug) > 80), 'new database constraint'
  union all select 9, 'at most one unpublished rule version per rule set', 'blocking',
         not exists (select 1 from public.platform_rule_versions where not is_published group by rule_id having count(*) > 1),
         'an unpublished version becomes the single open draft of its rule set'
  union all select 10, 'every published rule version has a publication time', 'blocking',
         not exists (select 1 from public.platform_rule_versions where is_published and published_at is null), 'it becomes the version''s effective date'
  union all select 11, 'phase 08 link columns absent on announcements', 'blocking',
         not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'announcements' and column_name in ('link_destination', 'source_rule_version_id')), 'Phase 09 adds them'
  union all select 12, 'existing guide categories fit the new length limits', 'info',
         not exists (select 1 from public.guide_categories where char_length(name) not between 2 and 80 or char_length(coalesce(description, '')) > 300 or char_length(slug) > 80),
         'the limits are added as NOT VALID: old rows are kept as they are, but edit them before changing them'
  union all select 13, 'existing rule texts fit the new length limits', 'info',
         not exists (select 1 from public.platform_rule_versions where char_length(title) > 120 or char_length(content) > 60000),
         'published versions are never changed; the limit applies to new versions'
  union all select 14, 'number of existing guides / published guides', 'info', true,
         (select count(*) || ' guides, ' || count(*) filter (where is_published) || ' published' from public.guides)
  union all select 15, 'number of existing rule sets / published versions', 'info', true,
         (select (select count(*) from public.platform_rules) || ' rule sets, ' || count(*) filter (where is_published) || ' published versions' from public.platform_rule_versions)
  union all select 16, 'admin roles that will receive the new guide / rule permissions', 'info', true,
         (select count(distinct arp.role_id) || ' role(s) hold guides.manage or rules.manage (super_admin always passes)' from public.admin_role_permissions arp join public.admin_permissions p on p.id = arp.permission_id and p.code in ('guides.manage', 'rules.manage'))
) c order by n;
