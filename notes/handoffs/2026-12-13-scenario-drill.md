# Scenario quick drill: thin slice (docs/39, 42, 43)

Built on branch `claude/scenario-drill`.

- `/scenario`: 15m + 5m charts stopped at a fresh touch of PDH/PDL/ONH/ONL (9:00 to 13:30 CT), long/short with drag
  handles and tick arrows, wait, no trade, optional note. The answer is saved, then the reveal comes back. Next card.
- Crosshair on both charts, ADR High/Low (docs/12), a recap of the last day, overnight and the week, and an optional
  fooling/running read saved with the answer. App menus are hidden on this page.
- Off unless `MOGMINE_SCENARIO_BARS` names a local 1m bar file; always off on Vercel. Bars from the 2026-08-31 session on are dropped.
- Answers use docs/43's revision contract, written to a local JSONL file. The migration is not applied. Moving to the
  tables should only change `lib/scenario/drill-server.ts`.
- Replay convention is `drill-preview-v1` (rules on `replayAnswer`). It is not `mech-replay-v2`; don't compare them.
- `renderChartSvg` got opt-in options (`futureSlots`, `scalePrices`, `compactHeader`) and `report.plot`. Defaults unchanged.

Chart documents are built in `drill-chart.ts`, not yet through `lib/scenario/causal-alignment.ts` (landed the same day).
One of the two should go.

Left out on purpose: the teaching-blocks renderer, review page, themed packs, phone/tailnet access.
Known gap: trade price pills can cover a level's price pill when the two prices are close.
