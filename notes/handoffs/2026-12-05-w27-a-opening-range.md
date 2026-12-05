# Opening-range completeness handoff (Wave 27 Lane A)

- The defect (confirmed in code before the lane): `openingRange()` in
  `lib/session-indicators.ts` computed high/low from whatever bars were present in the
  window and returned `{minutes, high, low, from, to}` with no completeness marker, while
  the value-area levels beside it received the coverage flag. A developing or gappy opening
  range was indistinguishable from a completed one, and the chart drew both identically.
- `lib/session-indicators.ts`: `OpeningRange` now carries `complete: boolean`. The window is
  complete when the expected bar count (`minutes / barMs`) is present, the first bar opens at
  the RTH open and the last ends at the window close. Values still come from the bars
  present — the flag, not silence, carries the caveat. Because `computeSessionIndicators`
  returns the ranges, every surface exposing its result exposes the flag by construction.
- Consumers traced: the chart-svg easel layer is the only consumer of the engine's ranges.
  The other two opening-range surfaces never used the engine and already guard themselves —
  the strategy-lab levels payload holds incomplete OR levels with the reason
  "opening range incomplete: X of Y bars", and the S8 `openingRange` skill skips with
  "Opening range has X of Y bars". Neither needed changes.
- `lib/chart-svg/layers.ts`: `indicatorLayers` now returns
  `{ svg, openingRange: { minutes, complete } | null }`. An incomplete range draws with the
  label `OR15 (incomplete)` / `OR30 (incomplete)` and the group class
  `opening-range incomplete`; a complete range draws exactly as before (`OR15`). No new
  visual language — the parenthetical state suffix follows the existing "(hindsight)"
  convention, and "incomplete" is the levels payload's own word for this construct.
- `lib/chart-svg/render.ts` + `telemetry.ts`: the drawn range's state is recorded on the
  render report and surfaces in the render telemetry as `opening_range: { minutes,
  complete } | null`.
- `lib/chart-svg/manifest.ts` + `pipeline.ts`: when a range was drawn, the render manifest
  records `indicators: { opening_range: { minutes, complete } }`, so a saved chart never
  reads as final when it was drawn from a developing or gappy window. Absent when the layer
  was off or no range exists.
- Tests (`lib/__tests__/chart-svg-opening-range.test.ts`, 8 new): engine — full windows
  complete (15/30, 1m and 5m bars), holes at the first/middle/last bar incomplete, a
  not-yet-closed window incomplete, `computeSessionIndicators` flag on both ranges incl. the
  OR30-still-developing case; render — complete range unmarked, gappy and developing ranges
  labelled "(incomplete)" in the SVG and in the telemetry; manifest — state recorded when
  supplied, field absent otherwise.
- Targeted results: new suite 8/8; chart-svg family + indicator-engine-package 139/139;
  session-indicators, chart-indicators, agent-levels, settlement-cross-surface,
  day-review-indicators, w14-c2-png 51/51; `npm run typecheck` clean; `check:file-length`
  exit 0. layers.ts 576 → 588 lines (already over the 450 target, grandfathered/advisory;
  growth is the result-type return and the label state). All other touched files are under
  target.
- PR opened without merging; the full gate is the coordinator-in-chief's.
