-- EYE v1.1 (docs/47, PR #395): allow attachments owned by EYE items.
-- The v1.1 code adds 'eye_items' to ATTACHMENT_OWNER_TYPES
-- (lib/agent/attachment-storage.ts), but the owner_type check constraint
-- written by 20261201210358_mogmine_w13_week_reviews_attachments.sql only
-- lists the seven journal owner types — confirming an eye_items upload
-- would insert a row Postgres rejects. This migration widens that one
-- constraint to match the code list exactly; nothing else changes.
-- Ships with PR #395 and is applied targeted-only AFTER the PR merges
-- (never a blanket `supabase db push` on the shared showmob-dev project;
-- 20261130051600_retire_legacy_bars stays unapplied). Until it is applied,
-- eye_items attachment confirms fail at the database — the /eye cards
-- already say the pictures aren't viewable yet in that state, so the
-- failure is honest, never silent. MogMine objects only.

alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_owner_type_check;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_owner_type_check
  check (owner_type in ('plans', 'journal_entries', 'daily_reviews', 'week_reviews', 'goals', 'memories', 'playbooks', 'eye_items'));
