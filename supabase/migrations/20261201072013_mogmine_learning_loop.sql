-- W12 learning loop (docs/33 §4): journal_entries, goals and memories as per-owner JSON collections.
-- Applied 2026-12-01 on showmob-dev as version 20261201072013 (mogmine_learning_loop); verified RLS, policies, triggers, 17-table allowlist.
-- Same shape as mogmine_practice_sessions / mogmine_lab_projects: (user_id, id) key, the sanitized domain record in
-- `record jsonb`, generated query columns, owner RLS behind mogmine_is_allowed(), server-owned timestamps. MogMine objects only.

create table public.mogmine_journal_entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  kind text not null generated always as (record->>'kind') stored check (kind in ('reflection', 'observation', 'lesson', 'check_in', 'preparation', 'note')),
  recorded_at text not null generated always as (record->>'recorded_at') stored check (recorded_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'),
  archived boolean not null generated always as (coalesce((record->>'archived')::boolean, false)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_journal_entries_recorded_idx on public.mogmine_journal_entries (user_id, recorded_at desc);
create index mogmine_journal_entries_kind_idx on public.mogmine_journal_entries (user_id, kind);

alter table public.mogmine_journal_entries enable row level security;
revoke all on table public.mogmine_journal_entries from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_journal_entries to authenticated, service_role;
create policy mogmine_journal_entries_own on public.mogmine_journal_entries for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_journal_entries_touch before insert or update on public.mogmine_journal_entries
  for each row execute function public.mogmine_touch_row();

create table public.mogmine_goals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  horizon text not null generated always as (record->>'horizon') stored check (horizon in ('month', 'week')),
  period text not null generated always as (record->>'period') stored check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2]|W[0-9]{2})$'),
  status text not null generated always as (record->>'status') stored check (status in ('active', 'done', 'dropped')),
  archived boolean not null generated always as (coalesce((record->>'archived')::boolean, false)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_goals_period_idx on public.mogmine_goals (user_id, horizon, period);
create index mogmine_goals_status_idx on public.mogmine_goals (user_id, status);

alter table public.mogmine_goals enable row level security;
revoke all on table public.mogmine_goals from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_goals to authenticated, service_role;
create policy mogmine_goals_own on public.mogmine_goals for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_goals_touch before insert or update on public.mogmine_goals
  for each row execute function public.mogmine_touch_row();

create table public.mogmine_memories (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  kind text not null generated always as (record->>'kind') stored check (kind in ('procedure', 'strategy', 'preference', 'observation', 'lesson', 'hypothesis', 'decision')),
  status text not null generated always as (record->>'status') stored check (status in ('candidate', 'confirmed', 'superseded', 'rejected')),
  archived boolean not null generated always as (coalesce((record->>'archived')::boolean, false)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_memories_kind_idx on public.mogmine_memories (user_id, kind);
create index mogmine_memories_status_idx on public.mogmine_memories (user_id, status);

alter table public.mogmine_memories enable row level security;
revoke all on table public.mogmine_memories from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_memories to authenticated, service_role;
create policy mogmine_memories_own on public.mogmine_memories for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_memories_touch before insert or update on public.mogmine_memories
  for each row execute function public.mogmine_touch_row();

-- Preserve every existing restore target (as in 20261130051555) and add the three new collections to the invoker allowlist.
create or replace function public.mogmine_replace_rows(p_table text, p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_table is null or p_table not in ('mogmine_trades', 'mogmine_mood_records', 'mogmine_mood_candidates', 'mogmine_accounts', 'mogmine_balance_checks', 'mogmine_challenges', 'mogmine_playbooks', 'mogmine_plans', 'mogmine_drills', 'mogmine_calls', 'mogmine_prompt_dismissals', 'mogmine_daily_reviews', 'mogmine_practice_sessions', 'mogmine_lab_projects', 'mogmine_journal_entries', 'mogmine_goals', 'mogmine_memories') then
    raise exception 'not a mogmine collection table: %', p_table using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'rows must be an array' using errcode = '22023';
  end if;
  perform set_config('mogmine.skip_cascade', 'on', true);
  execute format('delete from public.%I where user_id = auth.uid()', p_table);
  execute format('insert into public.%I (user_id, id, record) select auth.uid(), r->>''id'', r from jsonb_array_elements($1) as r', p_table)
    using p_rows;
  perform set_config('mogmine.skip_cascade', 'off', true);
end;
$$;
revoke all on function public.mogmine_replace_rows(text, jsonb) from public, anon;
grant execute on function public.mogmine_replace_rows(text, jsonb) to authenticated;
