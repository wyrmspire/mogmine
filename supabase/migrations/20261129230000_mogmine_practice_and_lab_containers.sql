-- AS-5 / AS-7: add MogMine-only containers. Apply after wave integration.
-- The record holds domain clocks. Row timestamps below are server bookkeeping for sync.
create table public.mogmine_practice_sessions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  account_id text not null generated always as (record->>'account_id') stored check (length(account_id) between 1 and 200),
  market_date text not null generated always as (record->>'market_date') stored check (market_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  status text not null generated always as (record->>'status') stored check (status in ('active', 'paused', 'completed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Multiple passes can share a campaign and market date.
create index mogmine_practice_sessions_campaign_idx on public.mogmine_practice_sessions (user_id, account_id, market_date);

-- B7 supplies the ResearchProject record and its behavior (docs/30 §3.5).
create table public.mogmine_lab_projects (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  playbook_id text generated always as (record->>'playbook_id') stored,
  status text not null generated always as (record->>'status') stored check (status in ('exploring', 'frozen', 'validated', 'rejected', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_lab_projects_playbook_idx on public.mogmine_lab_projects (user_id, playbook_id);

alter table public.mogmine_practice_sessions enable row level security;
revoke all on table public.mogmine_practice_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_practice_sessions to authenticated, service_role;
create policy mogmine_practice_sessions_own on public.mogmine_practice_sessions for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (
    user_id = (select auth.uid()) and (select public.mogmine_is_allowed())
    and exists (
      select 1 from public.mogmine_accounts as account
      where account.user_id = mogmine_practice_sessions.user_id and account.id = mogmine_practice_sessions.account_id
        and (
          (not (account.record ? 'environment') and account.record->>'mode' = 'replay')
          or (account.record->>'environment' = 'practice' and
            (not (account.record ? 'mode') or account.record->>'mode' = 'replay'))
        )
    )
  );
create trigger mogmine_practice_sessions_touch before insert or update on public.mogmine_practice_sessions
  for each row execute function public.mogmine_touch_row();

alter table public.mogmine_lab_projects enable row level security;
revoke all on table public.mogmine_lab_projects from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_lab_projects to authenticated, service_role;
create policy mogmine_lab_projects_own on public.mogmine_lab_projects for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_lab_projects_touch before insert or update on public.mogmine_lab_projects
  for each row execute function public.mogmine_touch_row();

-- Preserve existing restore targets and add the two containers to the invoker allowlist.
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
  if p_table is null or p_table not in ('mogmine_trades', 'mogmine_mood_records', 'mogmine_mood_candidates', 'mogmine_accounts', 'mogmine_balance_checks', 'mogmine_challenges', 'mogmine_playbooks', 'mogmine_plans', 'mogmine_drills', 'mogmine_calls', 'mogmine_prompt_dismissals', 'mogmine_daily_reviews', 'mogmine_practice_sessions', 'mogmine_lab_projects') then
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
