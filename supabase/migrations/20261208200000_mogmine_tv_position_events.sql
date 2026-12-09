-- TradingView position-alert inbox: staged pings from Chris's native Long/Short Position
-- drawing alerts (live only; Bar Replay never fires them). Generic journal shape
-- (user_id, id, record jsonb) so the agent API reads rows through the records plumbing.
-- Written ONLY by POST /api/v1/market/tradingview-positions (service role); the records
-- API refuses create/update/delete for this type in the command layer. A staged event is
-- an observation, never a trade: promotion into mogmine_trades is a separate human call.
create table public.mogmine_tv_position_events (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  parse_status text not null generated always as (record->>'parse_status') stored
    check (parse_status in ('parsed', 'unparsed')),
  level_hit text not null generated always as (coalesce(record->>'level_hit', 'unknown')) stored
    check (level_hit in ('entry', 'target', 'stop', 'unknown')),
  received_at text not null generated always as (record->>'received_at') stored
    check (received_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'),
  body_hash text not null generated always as (record->>'body_hash') stored
    check (body_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index mogmine_tv_position_events_received_idx
  on public.mogmine_tv_position_events (user_id, received_at desc);
create index mogmine_tv_position_events_hash_idx
  on public.mogmine_tv_position_events (user_id, body_hash, received_at desc);

comment on table public.mogmine_tv_position_events is
  'Staged TradingView position-alert pings (entry/target/stop observations). Webhook-written only; never journal trades.';

alter table public.mogmine_tv_position_events enable row level security;
revoke all on table public.mogmine_tv_position_events from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_tv_position_events to authenticated, service_role;
create policy mogmine_tv_position_events_own on public.mogmine_tv_position_events for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_tv_position_events_touch before insert or update on public.mogmine_tv_position_events
  for each row execute function public.mogmine_touch_row();
