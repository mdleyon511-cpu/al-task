-- Phase 17.1 composite-FK rollback removes only the three indexes
-- introduced by 20261223091046_phase17_1_composite_foreign_key_indexes.sql.
begin;

drop index if exists public.guides_published_version_fk_idx;
drop index if exists public.platform_rules_published_version_fk_idx;
drop index if exists public.rule_acknowledgements_version_rule_fk_idx;

commit;
