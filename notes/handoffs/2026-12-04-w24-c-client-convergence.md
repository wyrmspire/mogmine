# Wave 24 Lane C — client convergence: cache completeness + settlement parity

Two items: (1) the Wave 23 review's cache-finality claim, verified against the code and fixed;
(2) client settlement parity, Wave 23 Lane A's named follow-up — the in-app trade chart now
resolves PDC and the floor pivots from the same settlement the agent path uses.

## Worker note

agy (Antigravity CLI) could not be driven this run: every launch context available to the
coordinator — tmux session, plain SSH, and SSH with the desktop session bus/keyring env — was
answered "Please sign in", including `agy usage`, which had returned real usage earlier the same
evening after the SSH-context sign-in. Re-authenticating needs the owner at the machine (Google
approval), so the coordinator implemented the lane directly; this handoff and the PR state both
facts. The lane's design follows the Wave 23 Lane C pattern throughout.

## Item 1 — the cache-finality claim is REAL; fixed

Evidence on main before this change:

- `loadDayCandles` (`lib/candles.ts`) served a cached day set whenever `dayCandlesUsable` said
  so, and `dayCandlesUsable` returns true forever once `stored.fetchedAt - windowEndMs >=
  FRESH_EXIT_MS` (60 minutes) — timing only, no completeness condition anywhere on the path.
- `DayCandles` stores only `{ candles, baseTimeframe, fetchedAt }` — no coverage record — and
  the day-mode `/api/market-data` response carries no coverage either (the trade branch has
  `withCoverage`; the day branch never did), so a set cached while the archive still had gaps
  could never be recognized as partial.
- Contrast: the trade-candle cache (`candlesUsable`) does judge completeness via
  `coversTradeWindow`, and ADR history consumes day windows — so a frozen partial day also
  froze the ADR bands derived from it.

Fix (`lib/candles.ts` only): new pure `dayWindowComplete(candles, fromMs, toMs, baseTimeframe,
symbol)` — every bar time `expectedInsideBarTimes` expects inside the window is present (an
empty expectation, e.g. a holiday window, counts as complete). `loadDayCandles` now serves a
final-by-age cache only when it is complete or under a minute old; an incomplete final cache
falls through to the request. Every existing fallback is unchanged: a failed re-ask returns the
stale set, a response with fewer bars never replaces the cache, and the <1-minute freshness
window still absorbs repeat loads (so the ADR-history loads pay at most one re-ask per gappy
day per minute). `dayCandlesUsable` itself is untouched — the trade path is not affected.

Tests (`lib/__tests__/infer-times.test.ts`): completeness judged at the set's own timeframe
(a complete 5m set is not complete judged at 1m); complete+final served with zero requests;
gappy+final re-asked and the repaired set returned and written; gappy+final with a failing
request returns the stale set.

## Item 2 — client settlement parity

The client path never supplied a settlement, so `prior_session.settle` was never set and PDC /
pp / r1 / s1 / r2 / s2 could not compute in the chart even though the agent API resolved them.

- `lib/levels.ts` — the pure LV-02 picker `settlementQuoteFromDailyBars` moved here from
  `lib/agent/settlement.ts` (which imports and re-exports it; `yahooSettlementSource`,
  `chart-svg/resolve.ts` and the agent tests are unaffected), so agent and client share one
  picker next to the `SettlementQuote` type it produces.
- `app/api/market-data/route.ts` — day mode now serves `timeframe=1d`: window cap 40 days
  (intraday stays 26h), bars from `provider.getTickerDailyCandles`, response
  `{ candles, source: "Yahoo Finance", ticker, baseTimeframe: "1d" }`; empty or failed mirrors
  day mode's existing nothing-served response. No archive read: no daily bars are archived.
- `lib/settlement.ts` (new) — `loadSettlementQuote(symbol, priorSessionDate, deps?)` in the
  `DayCandleDependencies` style: IndexedDB cache under `settlement:{SYMBOL}:{date}` (a loaded
  quote is returned as-is — a completed session's settlement never changes), otherwise a fetch
  of the new daily mode over the same ±window the agent source asks (label −10d … +4d), picked
  with the shared LV-02 picker. Only non-null quotes are cached; every failure resolves to
  null. (The brief's dependency sketch included `now()`; it is omitted — no rule here is
  time-based.)
- `lib/chart-levels.ts` — `tradeLevels` / `tradeLevelReport` take a trailing
  `settlement?: SettlementQuote | null`, pass it into `extractSessionInputsFromCandles`, and
  append `settlementWithheld(...)` for the six keys exactly as the agent path does: omitted
  quote → all six withheld `{ reason: "no-settlement", window: "prior session", missingBars: 0 }`;
  quote + gappy prior window → PDC computes, pivots withheld by window. Existing callers are
  unchanged (trailing optional parameter).
- `components/useTradeLevels.ts` — the levels effect loads
  `loadSettlementQuote(trade.symbol, previousRegularSessionDate(sessionDate))` in the same
  fault-tolerant `Promise.all` batch as the ADR history (a failure degrades to withheld-by-name,
  never a failed read, never a wrong level).

Tests: `lib/__tests__/chart-levels.test.ts` gains the docs/12 worked example driven through
the client report (session 2026-11-12; quote 7640.5 → pdc 7640.5, pp 7619.75, r1 7692.25,
s1 7568.25, r2 7743.75, s2 7495.75), the no-quote withholding of all six by name, and the
gappy-prior case (PDC computes, pivots withheld `gaps`). New `lib/__tests__/settlement.test.ts`
covers the loader (labelled bar wins, request window mirrors the agent source, cache hit skips
the network, failure/label-less → null with nothing cached, unsupported symbol → null).
Withheld expectations in `chart-levels.test.ts`, `level-withheld.test.ts` and
`week-levels-loading.test.ts` were extended with the six named entries (and the sim-Thursday
`withheldText` gains "PDC, PP, R1, S1, R2, S2: no Yahoo 1d settlement (prior session)").
`agent-levels-settlement.test.ts` passes unchanged.

Scope note: the client is wired to the settlement resolution as it exists on main — the
Wave 23 Yahoo-daily seam (LV-02 picker, `source: "Yahoo 1d close"`, `isProxy: false`). Lane B's
source-order upgrade lands separately; because both surfaces share the picker and the quote
shape, the client inherits it through the seam without another wiring change.

## Changed files

- `lib/candles.ts` — `dayWindowComplete` + completeness gate in `loadDayCandles` (441 lines).
- `lib/levels.ts` — `settlementQuoteFromDailyBars` moved in (313 lines).
- `lib/agent/settlement.ts` — picker now imported/re-exported from `lib/levels.ts`.
- `app/api/market-data/route.ts` — day mode serves `timeframe=1d` (210 lines).
- `lib/settlement.ts` — new client loader (58 lines).
- `lib/chart-levels.ts` — settlement parameter + named withholding (257 lines).
- `components/useTradeLevels.ts` — settlement load in the levels effect (163 lines).
- Tests: `lib/__tests__/infer-times.test.ts`, `lib/__tests__/chart-levels.test.ts`,
  `lib/__tests__/settlement.test.ts` (new), `lib/__tests__/level-withheld.test.ts`,
  `lib/__tests__/week-levels-loading.test.ts`.

## Verification (targeted, per lane discipline)

- `node --test` over infer-times, chart-levels, level-withheld, week-levels-loading,
  settlement, agent-levels-settlement, agent-levels, levels, server-import-graph,
  day-review-indicators, chart-chrome, chart-svg, agent-candles-and-check,
  market-data-coverage, market-data-outcome — all pass (161 tests across the runs).
- `npx tsc --noEmit` — clean.
- `npm run check:file-length` — exit 0; no changed production file over the 450-line target.
