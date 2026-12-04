# Wave 20 — write-through top-up: candle loads persist what they fetch

Owner's intent, in his words: "Whenever the API is used, Vercel should automatically top it off
the best it can of the one-minute candles… we shouldn't have to manually top it off, it should be
a built-in feature." Before this wave, `loadAgentCandles` healed the response — it fetched Yahoo
bars for archive head/tail gaps, merged them in, and discarded them. The archive only grew via
the nightly cron (MES=F only; MNQ had no archive at all). Now a load persists what it fetched.

## What changed

- **New `lib/market-data/write-through.ts`** (46 lines): `ArchiveCandleWriter` (a rows sink),
  `defaultArchiveCandleWriter()` — the existing top-up store from `createTopUpStore()`, i.e. the
  exact store and `upsertCandles` the nightly cron uses; `null` when Supabase env is unconfigured —
  `yahooArchiveRows()` (cleaned bars → archive rows under the provider ticker, source
  `yahoo_finance`), and `persistFetchedBars()` (never throws; logs and swallows store failures).
- **`lib/agent/candles.ts`** (415 → 431 lines): `CandleLoader` gains an optional
  `archiveWriter`; `createCandleLoader` passes it through; `defaultCandleLoader` wires the
  default writer. In `loadAgentCandles`, after a successful Yahoo fetch and merge, the fetched
  bars are persisted before the response is built. The file header no longer claims "nothing is
  written to any store."

## Decisions the brief left to the lead

- **Precedence mechanism (reused, not rebuilt).** The guard already exists at row level in the
  database: trigger `mogmine_market_candles_preserve_databento` (migration
  `20261129041317_add_tradingview_market_source.sql`) ranks sources databento 3 > tradingview 2 >
  yahoo_finance 1 and vetoes a lower-rank UPDATE, which is what an upsert conflict becomes. The
  store's `upsertCandles` comment already relies on it ("The database trigger preserves
  higher-precedence rows, including concurrent writes"). Write-through uses that same upsert
  unchanged. Defense in depth on top: the loader only writes fetched bars **outside** the
  archive's `[firstBar, lastBar]` span, so a timestamp the archive already holds is never even a
  write target from a load.
- **Write set.** Only freshly fetched Yahoo bars at the edges (head, tail, or the full set on a
  full-window miss). Archive bars are never rewritten; cache hits and full-coverage archive hits
  write nothing.
- **1m only.** The store's row contract is 1m, and coarser archive reads aggregate from stored
  1m. Persisting Yahoo's 5m/15m aggregates would create stored rows that shadow the 1m-derived
  aggregation, so write-through fires only on 1m loads (pinned by a test). Consequence: a window
  read only at 5m/15m still waits for a 1m read or the nightly cron to top up.
- **Awaited, not fire-and-forget.** The upsert is awaited before responding so a serverless
  freeze can't drop it; it is one batched upsert of the fetched edge set (the store batches at
  1,000). Because `persistFetchedBars` swallows every failure, the response is byte-identical
  whether the store is healthy, throwing, or unconfigured (proven by deep-equal against a
  no-writer control in the tests).
- **Symbol follows the request.** Rows are written under the loader's resolved provider ticker
  (`MES=F`, `MNQ=F`) — the same key the cron writes. MNQ reads now accumulate an MNQ archive;
  the cron's MES-only scope is unchanged.
- **No coverage rows.** Write-through writes bars only. Session coverage reconciliation stays
  the cron's job; it owns session completeness, a load does not.
- **Provenance untouched.** The write happens after `providerName` is computed from what
  actually served the bars; W19 reporting is unchanged (asserted in the tail-gap test).

## Tests

New `lib/__tests__/agent-candles-write-through.test.ts` (8 tests): tail-gap fetch upserts
exactly the tail bars (with the fetched values, `MES=F`, source `yahoo_finance`); head-gap fetch
upserts exactly the head bars; full archive coverage → zero writes and zero upstream calls; a
fetched Yahoo bar colliding with a stored Databento bar → Databento wins (writer double
reproducing the trigger's rank rule; the other 59 bars land as Yahoo); throwing writer →
response deep-equals the no-writer control and the error is logged once; null writer → response
unchanged; MNQ gap load → `MNQ=F` rows written; 5m load → no writes.

Lead-run targeted checks (the coordinator runs the authoritative full gate): the 8 new tests
pass; neighboring suites pass — agent-candles-and-check, market-data-top-up, skills-execute,
trade-excursions, candle-cache, candle-retry, strategy-lab-agent-api, agent-slippage-and-check,
wave4-convergence, validation-truth; `npm run typecheck` clean; `npm run check:file-length`
exit 0 (neither touched file is over the 450 target; the 12 listed files are pre-existing and
untouched).

## Live-behavior note (for post-merge verification)

Early in a session day, read today's MES window via `GET /api/v1/candles`: the provider reports
`yahoo_finance` (or `supabase_archive+yahoo_finance` for a partial archive). Repeat the same
read after the in-memory cache expires (1–10 minutes) or read an adjacent uncached window: the
bars the first read fetched should now serve from `supabase_archive`, hours before the 23:00 UTC
cron. Any MNQ read creates the first MNQ archive rows; a later MNQ read of the same window
serves `supabase_archive`. A read overlapping a Databento session still reports
`databento_archive`, and stored Databento rows are unchanged by any of this.
