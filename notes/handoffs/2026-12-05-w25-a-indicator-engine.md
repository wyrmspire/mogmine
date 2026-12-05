# Wave 25 Lane A — indicator engine handoff

## Outcome

`lib/session-indicators.ts` is the single pure indicator engine. It owns the existing session VWAP and bands math plus the generic EMA recipe and the new weekly VWAP, overnight VWAP, value-area, and opening-range primitives. The engine imports only session/trade domain modules; it has no store, Supabase, service, or browser imports.

`lib/chart-indicators.ts` remains the interactive chart adapter. The SVG path now consumes the engine from `lib/chart-svg/indicators.ts` and `lib/chart-svg/layers.ts`.

## Removed/re-wired

- Deleted `sessionVwap` and `emaSeries` from `lib/chart-svg/geometry.ts`.
- Rewired SVG indicators to `vwapBandsSeries` and `emaSeries` in `session-indicators.ts`; renderer warmup/select/seed plumbing remains in chart-svg.
- Rewired `lib/ema.ts` to use the engine EMA loop. `EMA_CALC_VERSION` remains `ema200-v1`; `VWAP_CALC_VERSION` and `EMA_SERIES_CALC_VERSION` remain unchanged.
- Updated the existing W13 test to import the canonical engine helpers.

## Formulas and package decisions

- VWAP uses each bar's typical price `HLC3 = (high + low + close) / 3`, weighted by positive volume. Bands use the volume-weighted population variance accumulated with Welford's update (`m2 / volume`), then `VWAP ± 1σ` and `VWAP ± 2σ`. This is pre-existing math and its numbers were not changed.
- Generic EMA uses an SMA seed over the first `period` closes, then `alpha = 2 / (period + 1)` and `ema = close * alpha + prior * (1 - alpha)`.
- Weekly VWAP starts at the supplied week's Monday session open and accumulates across the week's session windows; the engine resets on a new week.
- Overnight VWAP includes bars from Globex open at 18:00 ET through, but not past, the 09:30 ET RTH open. Its final point is the close of the last complete pre-RTH bar.
- Value area is 70% of volume, with each full bar's volume assigned to the bar's HLC3 tick and expansion outward from the highest-volume tick. This is a 1-minute-bar approximation of a tick volume profile, not true trade-at-price volume.
- Opening range accepts 15 or 30 minutes and returns high/low bounds from complete bars beginning at 09:30 ET. The document layer uses `opening_range: 15 | 30` because callers need to choose the window explicitly; it avoids an ambiguous boolean while keeping the wire shape small.
- `layers.vwap_bands` draws the ±1σ edges (the base VWAP remains line-only unless bands are enabled). `weekly_vwap` and `overnight_vwap` are lines; weekly uses the theme VWAP family and overnight uses the settlement-family colour to distinguish the overnight context. `value_area` draws POC/VAH/VAL lines and a shared light shelf wash. `settlement_zone` consumes the already-resolved PDC level in `layers.levels`, never fetches settlement data, and is absent when PDC is absent. Its configurable half-width defaults to 1.00 point.

## Verification

Passed:

- `nice -n 10 npx tsc --noEmit --pretty false`
- `nice -n 10 node --test --test-concurrency=2 lib/__tests__/chart-svg*.test.ts lib/__tests__/session-indicators.test.ts lib/__tests__/chart-indicators.test.ts lib/__tests__/ema.test.ts lib/__tests__/indicator-engine-package.test.ts lib/__tests__/server-import-graph.test.ts` — 14/14 suites passed.
- Cross-surface tests cover chart adapter vs SVG engine VWAP/bands and generic EMA vs `computeEma200`.
- Package tests cover weekly reset, overnight upper bound, 15 vs 30 minute opening ranges, value-area sanity, and the shared EMA.
- Easel coverage asserts document validation, VWAP-band geometry, settlement-zone geometry, and absence when no resolved PDC is supplied.
- `git diff --check` passed.

`npm run check:file-length` could not complete in this sandbox: its child `git ls-files` spawn returned `EPERM`. Manual `wc -l` verification shows every changed production file is under 450 lines; the largest is `lib/chart-svg/layers.ts` at 441 lines.

## Follow-ups named, not done

- Add dedicated renderer geometry assertions for every new easel layer and an explicit unresolved-settlement render case to the broader chart visual suite.
- Weekly VWAP on a 1m document still depends on the loader reaching Monday within six 26h windows (~6.5 days); a holiday-shortened week is covered, but the loader cap is the binding limit and is named in loadWarmup.
- A future refinement can expose a configurable value-area tick-size/window object directly in the document; this lane keeps the engine caller-supplied API pure and uses the canonical symbol tick size in the SVG layer.

No commit or push was made.

## Coordinator amendments (post-Codex verification, before the PR)

Codex implemented the lane in one pass; the coordinator then merged current main (Lane C #351, Lane E) into the branch without conflicts and made these fixes, each verified by the targeted suites (152 tests + 36 guard tests, typecheck, check:file-length exit 0):

1. **Bands had two drawing paths.** Codex drew them in render.ts (±1σ, from computeIndicators) AND in layers.ts indicatorLayers (±1σ/±2σ, from a second computeSessionIndicators call anchored "rth" — a different VWAP from the easel's Globex session VWAP). The layers.ts copy is removed: bands draw once, in render.ts, from the single computeIndicators series, ±1σ at 0.65 opacity and ±2σ at 0.3. `layers.vwap_bands` works with or without the VWAP line; computeIndicators returns band points whenever computed and render.ts gates the drawing.
2. **computeIndicators performance.** Codex recomputed the engine series per bar (slice + filter + full recompute, O(n^2)). Replaced with one cumulative engine pass per session date, carried forward across bars that emit no point — identical values, pinned by the unchanged cross-surface test.
3. **Weekly VWAP warm-up was not actually extended.** warmupNeed flagged the need, but selectWarmup never added the week anchor (a weekly-only request trimmed warm-up to nothing) and loadWarmup stopped after a single 26h window at 1m. selectWarmup now anchors at the week-Monday session open and reports the warm-up incomplete when it is not covered; loadWarmup keeps loading (up to six windows) until the week anchor is covered. Two new tests pin the covered and uncovered cases.
4. **Overnight VWAP colour.** Codex used the settlement turquoise; the owner's grammar reserves turquoise for the settlement family. Overnight VWAP now uses the VWAP colour family, dashed (4 3) at 0.85 opacity.
5. **Value area framing.** The easel engine call is anchored "globex" (was "rth") so the profile matches the easel's session framing, and the zone is clamped to the session's x-extent instead of spanning the full plot width on multi-session windows. Engine points in indicatorLayers are placed at the bar they describe (close timestamp minus one bar), matching the main series placement.
6. **indicatorLayers early return.** It previously ran computeSessionIndicators on every render; it now returns before any engine call when no package layer is requested.
