-- Add TradingView as an authenticated forward-only archive source.
alter table public.mogmine_market_candles
  drop constraint mogmine_market_candles_source_check,
  add constraint mogmine_market_candles_source_check
    check (source in ('databento', 'tradingview', 'yahoo_finance'));

alter table public.mogmine_market_coverage
  drop constraint mogmine_market_coverage_source_check,
  add constraint mogmine_market_coverage_source_check
    check (source in ('databento', 'tradingview', 'yahoo_finance'));

alter table public.mogmine_market_archive_jobs
  drop constraint mogmine_market_archive_jobs_source_check,
  add constraint mogmine_market_archive_jobs_source_check
    check (source in ('databento', 'tradingview', 'yahoo_finance'));

-- Higher numeric rank is more authoritative. Same-source retries refresh;
-- lower-ranked writes cannot replace a row from a higher-ranked source.
create or replace function public.mogmine_preserve_databento_candle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_rank integer := case old.source when 'databento' then 3 when 'tradingview' then 2 else 1 end;
  new_rank integer := case new.source when 'databento' then 3 when 'tradingview' then 2 else 1 end;
begin
  if new_rank < old_rank then return null; end if;
  return new;
end;
$$;

-- Coverage shares a key across sources. Protect historical coverage during concurrent repair.
create trigger mogmine_market_coverage_preserve_source
  before update on public.mogmine_market_coverage
  for each row execute function public.mogmine_preserve_databento_candle();

-- Archive tables retain forced RLS and existing authenticated read policies.
-- Writes remain service-role-only; the webhook credential and service key are
-- server environment variables and are never exposed to clients.
revoke all on function public.mogmine_preserve_databento_candle() from public, anon, authenticated;
