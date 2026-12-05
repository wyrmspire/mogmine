# Wave 23, Lane C — Client-chart ADR loading (handoff)

Lane: Wave 23, Lane C (`wave-23/c-client-adr`), off main `daab08d`.
Status: implemented, targeted tests + typecheck + file-length check green, committed locally on `wave-23/c-client-adr`. NOT merged, pushed, or PR'd — awaiting wave integration.

## Root cause

Wave 21 taught `extractSessionInputsFromCandles` (`lib/levels.ts`) to derive the 14-session ADR history (docs/12 LV-04, OD-35) directly from the supplied candles and wired `buildAgentLevels` (`lib/agent/levels.ts`) to load those 14 prior regular sessions. The client trade-chart path never loaded that history:

- `components/useTradeLevels.ts` fetched only the prior session, today-to-entry, and the earlier sessions of the current week.
- `tradeLevelReport` (`lib/chart-levels.ts`) had no parameter for ADR history bars and never appended `adrWithheld(inputs.coverage.adr)` to its `withheld` list, so ADR bands (`adr_high`, `adr_low`, `adr_inner_high`, `adr_inner_low`) never resolved on the in-app trade chart and their absence was silently omitted from `withheld`.

## The change

- **`lib/chart-levels.ts`** (222 → 251 lines):
  - Added and exported `adrHistorySessionWindows(sessionDateStr)`, mapping `adrHistoryDates(sessionDateStr)` through `equityIndexSessionBounds(date)` to return the 14 prior regular session windows (`{ sessionDate, from, to }`, most recent first), matching `earlierWeekSessionWindows`.
  - Extended `tradeLevelReport` (and pass-through `tradeLevels`) with optional 5th parameter `adrHistory?: readonly (LevelCandles | null)[]`.
  - Filtered `adrHistory` to non-null entries matching `prior.baseTimeframe` (same rule as `matchingEarlier`).
  - Merged candles in order `[earlierWeek, prior, today, adrHistory]` and deduplicated by bar `time` (first copy wins) before calling `extractSessionInputsFromCandles`, preventing overlapping prior-session / earlier-week timestamps from being flagged corrupt by `indexSessionCandles`.
  - Appended `adrWithheld(inputs.coverage.adr)` to `withheld` whenever no computed level key starts with `adr_`, mirroring `buildAgentLevels`.
- **`components/useTradeLevels.ts`** (154 → 157 lines):
  - Loaded `adrHistorySessionWindows(windows.sessionDate)` in parallel with `prior`, `today`, and `earlierWeek` via `Promise.all(...map((w) => loadDayCandles(trade.symbol, w.from, w.to).catch(() => null)))` and passed `adrHistory` into `tradeLevelReport`.
  - Updated the file header comment to document the ADR history load.

## Degradation behavior & cost

- **Fault-tolerant loads:** Each of the 14 history day windows catches errors to `null`. A failed day, a timeframe mismatch (e.g. `5m` history day while `prior` is `1m`), or even a single missing bar in one session leaves all four ADR bands uncomputed (never guessed, OD-35) and reports them in `withheld` with window `"prior 14 sessions"` and reason `"gaps"` (with the total missing bar count). When no bars exist across the 14 prior sessions at all, all four report reason `"no-bars"`. Other levels (PDH/PDL/RTH/ONH/ONL/week) still compute normally.
- **Load cost:** Adds 14 day-window `loadDayCandles` calls per trade chart. Every history window is a completed regular session (`from`/`to` from `equityIndexSessionBounds`), so once fetched it is treated as final and served directly from the existing `loadDayCandles` IndexedDB cache (`day:<SYMBOL>:<from>:<to>`) across trades and reloads.

## Decisions not dictated by the brief

- **First-copy-wins deduplication via `!byTime.has(bar.time)`:** Rather than `new Map(bars.map((b) => [b.time, b]))` (where later entries overwrite earlier ones in JS), `tradeLevelReport` iterates in `[earlierWeek, prior, today, adrHistory]` order and inserts only when `!byTime.has(bar.time)`, strictly honoring "first copy wins" so `prior` / `earlierWeek` bars are never overwritten by overlapping `adrHistory` entries.

## Tests & existing-test updates

New tests in `lib/__tests__/chart-levels.test.ts`:
- `adrHistorySessionWindows` returns 14 windows, most recent equals `previousRegularSessionDate`, each matches `equityIndexSessionBounds`, including across the November DST boundary.
- Complete 14-session history resolves all four ADR bands (`adr_high`, `adr_low`, `adr_inner_high`, `adr_inner_low`) matching `computeAdrBands` on the fixture's Globex open and average range, with `withheld: []` (and verifies `tradeLevels` pass-through).
- Incomplete history (one `null` session, one session with a 1-bar gap, one session on a mismatched `5m` timeframe) withholds all four ADR keys with window `"prior 14 sessions"` and reason `"gaps"` (while PDH/PDL still compute); empty history withholds with reason `"no-bars"`.
- Overlapping history bars (including conflicting bars at prior-session timestamps) do not corrupt prior-day levels (`pdh`/`pdl` reflect `prior`, first copy wins) and all four ADR bands resolve.

Existing test expectation updates (intended behavior change — `tradeLevelReport` now appends ADR withheld entries when ADR does not resolve):
- `lib/__tests__/level-withheld.test.ts`:
  - `"the sim Thursday: ..."` — added the 4 ADR `"gaps"` entries (`prior 14 sessions`) to the `withheld` tuple assertion and `withheldText` expectation.
  - `"whole windows still draw every candle level except the unloaded week and ADR history"` — appended `adr_high`, `adr_low`, `adr_inner_high`, `adr_inner_low` to the expected withheld keys.
  - `"a Tuesday trade has the whole week loaded ..."` — replaced `assert.deepEqual(report.withheld, [])` with asserting the 4 ADR `"gaps"` / `"prior 14 sessions"` entries.
- `lib/__tests__/week-levels-loading.test.ts`:
  - `"a Thursday trade with Mon-Wed and Thu-to-entry bars emits week_high and week_low, only unloaded ADR withheld"` — replaced `assert.equal(report.withheld.length, 0)` with asserting that `report.withheld` contains only the 4 unloaded ADR keys (0 `not-loaded` week levels).

## Verification

- `nice -n 10 node --test --test-concurrency=2 lib/__tests__/chart-levels.test.ts lib/__tests__/level-withheld.test.ts lib/__tests__/week-levels-loading.test.ts lib/__tests__/server-import-graph.test.ts lib/__tests__/day-review-indicators.test.ts`: **35/35 passed**.
- `nice -n 10 npm run typecheck`: clean (exit 0).
- `npm run check:file-length`: exit 0 (`lib/chart-levels.ts` 251 lines, `components/useTradeLevels.ts` 157 lines — both under the 450-line target).
