-- Lane B: private Scenario Lab persistence (docs/39 invariants, docs/42 route
-- shape, docs/43 contract). PREPARED, NOT APPLIED to production / showmob-dev.
-- Do not `supabase db push` this to the shared project without an explicit
-- owner call; local run instructions live in docs/43-scenario-persistence.md.
-- MogMine objects only (shared Supabase boundary). Depends on earlier
-- migrations for auth.users, public.mogmine_is_allowed(), mogmine_touch_row().
--
-- Shape:
--   mogmine_scenarios           blind card only, SHA-pinned, owner-readable
--   mogmine_scenario_reveals    sealed outcome: owner may INSERT, never SELECT
--   mogmine_scenario_revisions  append-only hash-chained revisions (response,
--                               review, note), writable only via the RPC below
--   mogmine_scenario_reveal_log one row per gated reveal (evidence)
-- Answer-before-reveal is enforced in mogmine_scenario_reveal(): no durable
-- 'response' revision, no reveal. These tables are deliberately NOT added to
-- mogmine_replace_rows: a restore must never delete append-only history.

create table public.mogmine_scenarios (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  decision_id text not null check (length(decision_id) between 1 and 200),
  policy_version text not null check (length(policy_version) between 1 and 100),
  blind jsonb not null check (
    jsonb_typeof(blind) = 'object'
    and (blind->>'decision_id' = decision_id) is true
    -- Top-level leak guard; lib/scenario/persistence.ts checks recursively.
    and not (blind ?| array['outcome', 'reveal', 'aftermath_bars', 'replay_result'])
  ),
  blind_sha256 text not null check (blind_sha256 ~ '^[0-9a-f]{64}$'),
  current_revision integer not null default 0 check (current_revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_scenarios_decision_idx
  on public.mogmine_scenarios (user_id, decision_id);

create table public.mogmine_scenario_reveals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  scenario_id text not null,
  reveal jsonb not null check (jsonb_typeof(reveal) = 'object'),
  reveal_sha256 text not null check (reveal_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, scenario_id),
  foreign key (user_id, scenario_id)
    references public.mogmine_scenarios (user_id, id) on delete cascade
);

create table public.mogmine_scenario_revisions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  scenario_id text not null,
  revision integer not null check (revision > 0),
  request_id text not null check (length(request_id) between 1 and 200),
  kind text not null check (kind in ('scenario', 'response', 'review', 'note')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  -- SHA-256 of canonical JSON, computed by the caller (lib/scenario/
  -- persistence.ts / MogMech runner share the canonical form; Postgres jsonb
  -- text is not that form, so the pin is stored, not recomputed here). It
  -- chains revisions and detects later tampering; it does not attest the
  -- author, who wrote the payload anyway.
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  prev_sha256 text check (prev_sha256 is null or prev_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, scenario_id, revision),
  unique (user_id, request_id),
  foreign key (user_id, scenario_id)
    references public.mogmine_scenarios (user_id, id) on delete cascade,
  check ((revision = 1) = (prev_sha256 is null))
);
create index mogmine_scenario_revisions_kind_idx
  on public.mogmine_scenario_revisions (user_id, scenario_id, kind);

create table public.mogmine_scenario_reveal_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  scenario_id text not null,
  response_revision integer not null check (response_revision > 0),
  revealed_at timestamptz not null default now(),
  foreign key (user_id, scenario_id)
    references public.mogmine_scenarios (user_id, id) on delete cascade
);

comment on table public.mogmine_scenarios is
  'Private Scenario Lab blind cards (decision-time only, outcome sealed elsewhere).';
comment on table public.mogmine_scenario_reveals is
  'Sealed scenario outcomes. Owner inserts, never selects; read only via mogmine_scenario_reveal() after a response revision exists.';
comment on table public.mogmine_scenario_revisions is
  'Append-only hash-chained scenario revisions. Insert only via mogmine_scenario_append_revision().';

-- Append-only: updates are refused for every role (deletes are grant-blocked
-- for app roles below; FK cascade / admin account deletion still works).
create function public.mogmine_scenario_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'scenario history is append-only' using errcode = '42501';
end;
$$;
create trigger mogmine_scenario_revisions_no_update
  before update on public.mogmine_scenario_revisions
  for each row execute function public.mogmine_scenario_append_only();
create trigger mogmine_scenario_reveals_no_update
  before update on public.mogmine_scenario_reveals
  for each row execute function public.mogmine_scenario_append_only();
create trigger mogmine_scenarios_touch
  before insert or update on public.mogmine_scenarios
  for each row execute function public.mogmine_touch_row();

alter table public.mogmine_scenarios enable row level security;
revoke all on table public.mogmine_scenarios from public, anon, authenticated;
-- No update/delete: current_revision moves only inside the append RPC.
grant select, insert on table public.mogmine_scenarios to authenticated;
grant select, insert, update, delete on table public.mogmine_scenarios to service_role;
create policy mogmine_scenarios_own on public.mogmine_scenarios
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create policy mogmine_scenarios_insert_own on public.mogmine_scenarios
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_scenario_reveals enable row level security;
revoke all on table public.mogmine_scenario_reveals from public, anon, authenticated;
-- Seal-only for the owner: insert yes, select NO (the gate is the only read).
grant insert on table public.mogmine_scenario_reveals to authenticated;
grant select, insert, delete on table public.mogmine_scenario_reveals to service_role;
create policy mogmine_scenario_reveals_insert_own on public.mogmine_scenario_reveals
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_scenario_revisions enable row level security;
revoke all on table public.mogmine_scenario_revisions from public, anon, authenticated;
-- Read own history; writes only through the definer RPC (locking + chain).
grant select on table public.mogmine_scenario_revisions to authenticated;
grant select, insert, delete on table public.mogmine_scenario_revisions to service_role;
create policy mogmine_scenario_revisions_own on public.mogmine_scenario_revisions
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

alter table public.mogmine_scenario_reveal_log enable row level security;
revoke all on table public.mogmine_scenario_reveal_log from public, anon, authenticated;
grant select on table public.mogmine_scenario_reveal_log to authenticated;
grant select, insert, delete on table public.mogmine_scenario_reveal_log to service_role;
create policy mogmine_scenario_reveal_log_own on public.mogmine_scenario_reveal_log
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));

-- Append one revision: idempotency first (a landed requestId replays even
-- with a now-stale expectedRevision; same requestId, different content is a
-- conflict), then the optimistic lock. Errors: 40001 = revision_conflict
-- (app maps to HTTP 409), 23505 = request_id_reused (409), 42501 = refused.
create function public.mogmine_scenario_append_revision(
  p_scenario_id text,
  p_expected_revision integer,
  p_request_id text,
  p_kind text,
  p_payload jsonb,
  p_payload_sha256 text
)
returns table (revision integer, payload_sha256 text, replayed boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_current integer;
  v_prior public.mogmine_scenario_revisions%rowtype;
  v_prev_sha text;
begin
  if v_user is null or not public.mogmine_is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_kind not in ('scenario', 'response', 'review', 'note')
     or jsonb_typeof(p_payload) is distinct from 'object'
     or p_payload_sha256 !~ '^[0-9a-f]{64}$'
     or length(coalesce(p_request_id, '')) not between 1 and 200 then
    raise exception 'invalid revision request' using errcode = '22023';
  end if;
  if p_kind = 'response'
     and coalesce(p_payload->>'action', '') not in ('long', 'short', 'wait', 'no-trade', 'discuss') then
    raise exception 'response action must be long/short/wait/no-trade/discuss'
      using errcode = '22023';
  end if;

  select s.current_revision into v_current
  from public.mogmine_scenarios as s
  where s.user_id = v_user and s.id = p_scenario_id
  for update;
  if not found then
    raise exception 'scenario not found' using errcode = '42501';
  end if;

  select r.* into v_prior
  from public.mogmine_scenario_revisions as r
  where r.user_id = v_user and r.request_id = p_request_id;
  if found then
    if v_prior.scenario_id = p_scenario_id and v_prior.kind = p_kind
       and v_prior.payload_sha256 = p_payload_sha256 then
      return query select v_prior.revision, v_prior.payload_sha256, true;
      return;
    end if;
    raise exception 'request_id_reused' using errcode = '23505';
  end if;

  if p_expected_revision is distinct from v_current then
    raise exception 'revision_conflict: expected %, current %',
      p_expected_revision, v_current using errcode = '40001';
  end if;

  -- Post-reveal provenance (review, authored research note): the payload
  -- must pin the actual recorded reveal, not merely a well-formed hash.
  -- A reveal-log row proves the seal was opened through the gate for the
  -- named answer (the log only ever records the first response), and the
  -- pin must equal the sealed object's pin. Authorless notes are
  -- bookkeeping and stay exempt. Idempotent replays returned above:
  -- they were verified when they first landed.
  if p_kind = 'review'
     or (p_kind = 'note' and p_payload ? 'author') then
    if coalesce(p_payload->>'response_revision', '') !~ '^[0-9]+$'
       or coalesce(p_payload->>'reveal_sha256', '') !~ '^[0-9a-f]{64}$' then
      raise exception 'review/note must pin response_revision and reveal_sha256'
        using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.mogmine_scenario_reveal_log as lg
      where lg.user_id = v_user and lg.scenario_id = p_scenario_id
        and lg.response_revision = (p_payload->>'response_revision')::integer
    ) then
      raise exception 'reveal_required: no recorded reveal for the named answer'
        using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.mogmine_scenario_reveals as rv
      where rv.user_id = v_user and rv.scenario_id = p_scenario_id
        and rv.reveal_sha256 = p_payload->>'reveal_sha256'
    ) then
      raise exception 'reveal_sha256 does not match the sealed reveal'
        using errcode = '22023';
    end if;
  end if;

  select r.payload_sha256 into v_prev_sha
  from public.mogmine_scenario_revisions as r
  where r.user_id = v_user and r.scenario_id = p_scenario_id
  order by r.revision desc limit 1;

  insert into public.mogmine_scenario_revisions
    (user_id, scenario_id, revision, request_id, kind, payload, payload_sha256, prev_sha256)
  values
    (v_user, p_scenario_id, v_current + 1, p_request_id, p_kind, p_payload,
     p_payload_sha256, v_prev_sha);
  update public.mogmine_scenarios
  set current_revision = v_current + 1
  where user_id = v_user and id = p_scenario_id;

  return query select v_current + 1, p_payload_sha256, false;
end;
$$;
revoke all on function public.mogmine_scenario_append_revision(text, integer, text, text, jsonb, text)
  from public, anon;
grant execute on function public.mogmine_scenario_append_revision(text, integer, text, text, jsonb, text)
  to authenticated;

-- The server gate: reveal only after a durable response revision exists.
create function public.mogmine_scenario_reveal(p_scenario_id text)
returns table (reveal jsonb, reveal_sha256 text, response_revision integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_response_revision integer;
begin
  if v_user is null or not public.mogmine_is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select min(r.revision) into v_response_revision
  from public.mogmine_scenario_revisions as r
  where r.user_id = v_user and r.scenario_id = p_scenario_id and r.kind = 'response';
  if v_response_revision is null then
    raise exception 'answer_required: no durable response revision for this scenario'
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.mogmine_scenario_reveals as rv
    where rv.user_id = v_user and rv.scenario_id = p_scenario_id
  ) then
    raise exception 'scenario reveal not found' using errcode = '42501';
  end if;
  insert into public.mogmine_scenario_reveal_log (user_id, scenario_id, response_revision)
  values (v_user, p_scenario_id, v_response_revision);
  return query
    select rv.reveal, rv.reveal_sha256, v_response_revision
    from public.mogmine_scenario_reveals as rv
    where rv.user_id = v_user and rv.scenario_id = p_scenario_id;
end;
$$;
revoke all on function public.mogmine_scenario_reveal(text) from public, anon;
grant execute on function public.mogmine_scenario_reveal(text) to authenticated;
