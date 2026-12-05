# Wave 25 Lane C — Settlement truth on every surface

Status: PR open, not merged. Coordinator-in-chief runs the full gate.
Sources: the 2026-12-04 shakedown punch list, items 2–3.

## Defect 1 — /levels dropped settlement alternatives

**Where they were dropped:** `buildSource` in
`lib/agent/production-settlement-source.ts`. Its winner branches each
attached at most one pre-selected alternative and returned early:

- Stated wins → alternatives held only a stored `cme` row. A stored
  `yahoo_1d` row was never read in that branch (its lookup sat below
  the early return), and the live Yahoo fallback was never consulted.
- CME wins → alternatives held only a stored `yahoo_1d` row; with no
  stored row, the live fallback was never consulted either.
- Nothing writes `yahoo_1d` rows today, so in practice the Yahoo value
  existed only behind the fallback — which no winning branch reached.
  Result, exactly as the shakedown observed: stated 7413.25 won and
  was named, `alternatives: []`, and the Yahoo 7415.25 appeared nowhere.

**Fix:** the source now assembles every consulted source's quote as a
candidate in precedence order (stated > CME > Yahoo), returns the
first as the winner, and carries the rest as `alternatives`
(`settlementProvenance` already adds `delta_points` against the
winner). Precisely which sources feed alternatives:

- a stored `cme` row, when one exists;
- the Yahoo quote, in one of two forms: a stored `yahoo_1d` row when
  one exists (the archived quote for the session; the live fallback is
  then NOT consulted), otherwise the live Yahoo fallback — which is
  now consulted even when a stated or CME row wins, so the Yahoo
  alternative can ride. A fallback that throws or returns null
  contributes nothing and never blocks the winner.

Winner selection, labels, and `isProxy` flags are unchanged. One
behavior note: a levels or render request whose session has a stated
or CME settlement and no stored `yahoo_1d` row now also makes the
Yahoo daily fetch, to source the alternative.

## Defect 2 — charts/render resolved settlement Yahoo-only

`lib/chart-svg/resolve.ts`'s `defaultResolveLevels` fell back to
`defaultSettlementSource()` (the Yahoo-only source) — and the
production chain never reached it: `ChartLookups` declared a
`settlementSource` slot, but the charts/render route never filled it
and `lib/chart-svg/pipeline.ts` never threaded it into the
`resolveLevels` call. Live split (shakedown): SVG PDC 7415.25 vs
/levels PDC 7413.25 for the same session.

**Fix (composition at the route layer, the production-candle-loader
pattern; #185a untouched — no new imports in `lib/chart-svg/*` or the
`handle.ts` graph, and the server-import-graph suite passes):**

- `app/api/v1/charts/render/route.ts` passes
  `settlementSource: productionSettlementSource()` alongside
  `loader: productionCandleLoader()`, mirroring the levels route.
- `lib/chart-svg/pipeline.ts` threads `lookups.settlementSource` into
  the `resolveLevels` invocation.
- `lib/chart-svg/resolve.ts` extends the `resolveLevels` `who` type
  with the `settlementSource` the default resolver already accepted.

## Tests (targeted; full gate is the coordinator-in-chief's)

- `settlement-resolution.test.ts` (+5): stated winner + live Yahoo
  alternative; CME winner + live Yahoo alternative; stated winner
  carrying CME then Yahoo alternatives in precedence order; a stored
  `yahoo_1d` row serving as the Yahoo quote with the fallback provably
  unconsulted (as alternative and as winner); a throwing fallback
  contributing nothing.
- `settlement-cross-surface.test.ts` (new): the shakedown's exact
  situation — stated 7413.25 on record for the prior session, Yahoo
  7415.25 behind the fallback. /levels PDC = 7413.25 with the Yahoo
  alternative at `delta_points: 2`; a chart rendered through
  `buildChart` with the production source composed as the route now
  wires it draws PDC = 7413.25, equal to /levels. A control rendering
  through a Yahoo-only source draws 7415.25, proving the pin can tell
  the split apart.
- Suites run green: settlement-resolution, settlement-cross-surface,
  settlement, settlement-store, settlement-record, cme-settlements,
  agent-levels-settlement, chart-svg, chart-svg-w13/w14/w14-c2/
  w14-c2-png/w15/w18, chart-svg-grammar, chart-svg-visual,
  server-import-graph, levels, chart-levels, level-withheld —
  160 pass / 0 fail. Typecheck clean; `check:file-length` exit 0.
