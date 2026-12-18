-- Fix: mogmine_plan_attachments has RLS policies but no table privileges.
-- The table was created by 20261201064130_mogmine_plan_attachments.sql with
-- owner select/insert policies (owner delete added by 20261201210358), but
-- no migration ever issued the GRANT those policies govern. Live ACL
-- verified 2026-12-18 in pg_catalog: anon, authenticated and service_role
-- hold only REFERENCES/TRIGGER/TRUNCATE — no SELECT, no INSERT for any app
-- role — and the table has 0 rows: the docs/35 attachment pipeline has
-- never stored a picture in production. PR #395 (EYE v1.1 pictures) hit
-- this as 503 "permission denied for table mogmine_plan_attachments" when
-- scripts/eye-seed-images.mjs tried its first upload.
--
-- This grants exactly the privileges the three existing policies govern —
-- select, insert, delete — and nothing else. NO update: attachments are
-- immutable (a stored row always means "ready"; a correction is a delete
-- plus a fresh upload). Roles: authenticated is the role all three
-- policies name (owner sessions); service_role is how the agent API
-- reaches the table (agent-token auth, service-key client), and it too
-- was grant-blocked. Contrast the EYE tables (20261218070000), which
-- grant explicitly — this table simply never got its grant.
-- Ships with its PR and is applied targeted-only AFTER the merge (never
-- a blanket `supabase db push` on the shared showmob-dev project;
-- 20261130051600_retire_legacy_bars stays unapplied). MogMine objects only.

grant select, insert, delete on table public.mogmine_plan_attachments to authenticated;
grant select, insert, delete on table public.mogmine_plan_attachments to service_role;
