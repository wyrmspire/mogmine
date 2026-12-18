-- EYE (docs/47): MogMine's judgment journal. Agents submit questions, Chris
-- answers (choice + explanation, assisted/independent), agents read answers
-- back and record what they did about them (revisions), and agents post
-- software-change notices to his bulletin board (changes).
-- PREPARED, NOT APPLIED to production / showmob-dev. Do not
-- `supabase db push` this to the shared project without an explicit owner
-- call; the /eye page and the /api/v1/eye routes fail closed as
-- "unavailable" until it is applied. MogMine objects only (shared Supabase
-- boundary). Depends on earlier migrations for auth.users,
-- public.mogmine_is_allowed(), mogmine_touch_row().
--
-- Shape:
--   mogmine_eye_items     one row per question an agent asks Chris
--   mogmine_eye_answers   append-only answers (a re-answer is a new
--                         revision, never an edit)
--   mogmine_eye_revisions append-only agent follow-ups: what the software
--                         did about an answer
--   mogmine_eye_changes   the bulletin board: software changes, optionally
--                         linked back to the eye item that caused them
-- These tables are deliberately NOT added to mogmine_replace_rows: a
-- restore must never delete judgment history.

create table public.mogmine_eye_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  agent text not null check (length(agent) between 1 and 100),
  category text not null check (category in (
    'picture_verdict', 'definition_pick', 'look_and_feel',
    'trading_question', 'software_change', 'other'
  )),
  priority text not null default 'normal' check (priority in ('blocking', 'normal', 'whenever')),
  question text not null check (length(question) between 1 and 2000),
  detail text check (detail is null or length(detail) <= 8000),
  options jsonb check (options is null or jsonb_typeof(options) = 'array'),
  artifact jsonb check (artifact is null or jsonb_typeof(artifact) = 'object'),
  status text not null default 'awaiting' check (status in ('awaiting', 'answered')),
  seen_at timestamptz,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_eye_items_queue_idx
  on public.mogmine_eye_items (user_id, status, priority, created_at);

create table public.mogmine_eye_answers (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id text not null,
  revision integer not null check (revision > 0),
  choice text check (choice is null or length(choice) between 1 and 200),
  free_text text check (free_text is null or length(free_text) <= 8000),
  explanation text check (explanation is null or length(explanation) <= 8000),
  assistance text not null check (assistance in ('independent', 'assisted', 'unknown')),
  created_at timestamptz not null default now(),
  primary key (user_id, item_id, revision),
  foreign key (user_id, item_id)
    references public.mogmine_eye_items (user_id, id) on delete cascade,
  check (coalesce(length(choice), 0) + coalesce(length(free_text), 0) > 0)
);
create index mogmine_eye_answers_item_idx
  on public.mogmine_eye_answers (user_id, item_id, revision);

create table public.mogmine_eye_revisions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id text not null,
  revision integer not null check (revision > 0),
  agent text not null check (length(agent) between 1 and 100),
  body text not null check (length(body) between 1 and 8000),
  ref text check (ref is null or length(ref) <= 500),
  created_at timestamptz not null default now(),
  primary key (user_id, item_id, revision),
  foreign key (user_id, item_id)
    references public.mogmine_eye_items (user_id, id) on delete cascade
);
create index mogmine_eye_revisions_item_idx
  on public.mogmine_eye_revisions (user_id, item_id, revision);

create table public.mogmine_eye_changes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  agent text not null check (length(agent) between 1 and 100),
  title text not null check (length(title) between 1 and 500),
  body text check (body is null or length(body) <= 8000),
  ref_kind text check (ref_kind is null or ref_kind in ('pr', 'commit', 'version', 'release', 'other')),
  ref text check (ref is null or length(ref) <= 1000),
  -- The eye item whose answer caused this change, when there is one. No FK:
  -- a change notice must never be refused because its cause was deleted;
  -- the API verifies the item exists at post time instead (docs/47).
  eye_item_id text check (eye_item_id is null or length(eye_item_id) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_eye_changes_item_idx
  on public.mogmine_eye_changes (user_id, eye_item_id);
create index mogmine_eye_changes_created_idx
  on public.mogmine_eye_changes (user_id, created_at desc);

comment on table public.mogmine_eye_items is
  'EYE questions agents ask Chris (docs/47). status/seen_at/answered_at move only from his page.';
comment on table public.mogmine_eye_answers is
  'EYE answers, append-only: revision 1 is the first answer; a later revision corrects it, never edits it.';
comment on table public.mogmine_eye_revisions is
  'Agent follow-ups on an EYE item: what changed because of his answer. Append-only.';
comment on table public.mogmine_eye_changes is
  'EYE bulletin board: software-change notices agents post for Chris, optionally linked to the eye item that caused them.';

-- Answers, revisions and changes are history: updates are refused for
-- every role (deletes are grant-blocked for app roles below; FK cascade /
-- admin account deletion still works). Items are the only mutable table:
-- his page moves status, seen_at and answered_at.
create function public.mogmine_eye_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'eye history is append-only' using errcode = '42501';
end;
$$;
create trigger mogmine_eye_answers_no_update
  before update on public.mogmine_eye_answers
  for each row execute function public.mogmine_eye_append_only();
create trigger mogmine_eye_revisions_no_update
  before update on public.mogmine_eye_revisions
  for each row execute function public.mogmine_eye_append_only();
create trigger mogmine_eye_changes_no_update
  before update on public.mogmine_eye_changes
  for each row execute function public.mogmine_eye_append_only();
create trigger mogmine_eye_items_touch
  before insert or update on public.mogmine_eye_items
  for each row execute function public.mogmine_touch_row();

alter table public.mogmine_eye_items enable row level security;
revoke all on table public.mogmine_eye_items from public, anon, authenticated;
grant select, insert, update on table public.mogmine_eye_items to authenticated;
grant select, insert, update, delete on table public.mogmine_eye_items to service_role;
create policy mogmine_eye_items_own on public.mogmine_eye_items
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_eye_items_insert_own on public.mogmine_eye_items
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_eye_items_update_own on public.mogmine_eye_items
  for update to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_eye_answers enable row level security;
revoke all on table public.mogmine_eye_answers from public, anon, authenticated;
grant select, insert on table public.mogmine_eye_answers to authenticated;
grant select, insert, delete on table public.mogmine_eye_answers to service_role;
create policy mogmine_eye_answers_own on public.mogmine_eye_answers
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_eye_answers_insert_own on public.mogmine_eye_answers
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_eye_revisions enable row level security;
revoke all on table public.mogmine_eye_revisions from public, anon, authenticated;
grant select, insert on table public.mogmine_eye_revisions to authenticated;
grant select, insert, delete on table public.mogmine_eye_revisions to service_role;
create policy mogmine_eye_revisions_own on public.mogmine_eye_revisions
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_eye_revisions_insert_own on public.mogmine_eye_revisions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_eye_changes enable row level security;
revoke all on table public.mogmine_eye_changes from public, anon, authenticated;
grant select, insert on table public.mogmine_eye_changes to authenticated;
grant select, insert, delete on table public.mogmine_eye_changes to service_role;
create policy mogmine_eye_changes_own on public.mogmine_eye_changes
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_eye_changes_insert_own on public.mogmine_eye_changes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
