-- Wave 24 Lane B: proposed CME/trader/Yahoo settlement archive. Apply only after review.
create table public.mogmine_market_settlements (
  symbol text not null check (symbol in ('MES=F', 'MNQ=F')),
  session_date date not null,
  contract text check (contract is null or contract ~ '^(ES|MES|NQ|MNQ)[HMUZ][0-9]$'),
  settle numeric not null check (settle > 0),
  source text not null check (source in ('cme', 'trader_stated', 'yahoo_1d')),
  stated_by uuid null,
  published_at timestamptz null,
  ingested_at timestamptz not null default now(),
  primary key (symbol, session_date, source)
);
comment on table public.mogmine_market_settlements is 'Shared settlement archive. Sources coexist; code precedence is trader stated, CME, Yahoo 1d.';
comment on column public.mogmine_market_settlements.symbol is 'Continuous micro-futures ticker.';
comment on column public.mogmine_market_settlements.session_date is 'The settled CME trade date.';
comment on column public.mogmine_market_settlements.contract is 'Lead outright contract when known.';
comment on column public.mogmine_market_settlements.settle is 'Daily settlement price.';
comment on column public.mogmine_market_settlements.source is 'Provenance source; sources coexist by primary key.';
comment on column public.mogmine_market_settlements.stated_by is 'Auth user id when source is trader_stated.';
comment on column public.mogmine_market_settlements.published_at is 'When the source published the value.';
comment on column public.mogmine_market_settlements.ingested_at is 'When this row entered the archive.';
alter table public.mogmine_market_settlements enable row level security;
alter table public.mogmine_market_settlements force row level security;
revoke all on table public.mogmine_market_settlements from public, anon, authenticated;
grant select on table public.mogmine_market_settlements to authenticated;
grant select, insert, update, delete on table public.mogmine_market_settlements to service_role;
create policy mogmine_market_settlements_shared_read on public.mogmine_market_settlements for select to authenticated using (true);
