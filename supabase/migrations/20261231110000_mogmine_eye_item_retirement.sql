-- MogMine EYE: retire superseded questions (NerdOut 71).
-- Adds a third item status, 'retired', plus the audit fields that make a
-- retirement source-linked: who retired it, when, and what supersedes it.
-- Answers and revisions are append-only history and are untouched here.
-- PREPARED ONLY: no wave applies this; it ships with the PR for review.

alter table public.mogmine_eye_items
  add column retired_at timestamptz,
  add column retired_by text check (retired_by is null or length(retired_by) between 1 and 100),
  add column superseded_by text check (superseded_by is null or length(superseded_by) between 1 and 500),
  add column retire_reason text check (retire_reason is null or length(retire_reason) <= 2000);

alter table public.mogmine_eye_items
  drop constraint if exists mogmine_eye_items_status_check;
alter table public.mogmine_eye_items
  add constraint mogmine_eye_items_status_check
  check (status in ('awaiting', 'answered', 'retired'));

-- A retired item must carry its audit trail; a live item must not look retired.
alter table public.mogmine_eye_items
  add constraint mogmine_eye_items_retirement_shape
  check (
    (status = 'retired' and retired_at is not null and retired_by is not null and superseded_by is not null)
    or (status <> 'retired' and retired_at is null and superseded_by is null)
  );
