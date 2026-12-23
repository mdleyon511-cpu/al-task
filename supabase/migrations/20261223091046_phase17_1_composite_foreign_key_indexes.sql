-- Phase 17.1 follow-up: add full composite indexes for three composite FKs
-- flagged by Supabase's linter. The task_submissions FK is already uniquely
-- narrowed by ts_reservation_key(reservation_id), so no duplicate is added.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create index if not exists guides_published_version_fk_idx
  on public.guides (published_version_id, id)
  where published_version_id is not null;

create index if not exists platform_rules_published_version_fk_idx
  on public.platform_rules (published_version_id, id)
  where published_version_id is not null;

create index if not exists rule_acknowledgements_version_rule_fk_idx
  on public.rule_acknowledgements (rule_version_id, rule_id);

commit;
