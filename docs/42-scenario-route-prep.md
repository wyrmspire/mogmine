# 42 — Scenario route prep (docs/39+40+41 → thin code, 2026-12-13)

Status: **prep only. No route, no deploy, no journal/live data.** This files the
route shape and lands the chart-svg gaps docs/40 named, so the route build is
assembly, not invention. Canonical renderer stays `lib/chart-svg` (docs/40
option 2: route inside MogMine behind existing Supabase auth, dev on VM
agentforge2027 bound to Tailscale only, production via Vercel when Chris says).

## Route shape (to build, not built)

- `app/scenario/` page (auth-gated like journal): pack list → scenario card →
  response panel → reveal/review. Stacked full-width timeframes (15m terrain +
  5m entry first), same candle width, roles labeled, price+time axes (docs/39).
- Server: scenario/response/reveal objects per docs/39 sketch, private
  `mogmine_` tables only, **answer-before-reveal enforced server-side** (reveal
  endpoint refuses until a durable response row exists; outcome ref sealed,
  never in the card payload). Autosave-before-Next with explicit unsynced
  state + retry (picker contract). No public JSON (docs/41 leave-behind).
- Content language per docs/41: typed blocks, strict validator fail-closed,
  semantic tokens; exercise+hidden answer, choice (A/B/both/neither),
  checklist, annotated-figure = chart-svg easel block. Revisions append-only
  with expectedRevision/idempotency when coaching artifacts land — not MVP.
- Policy naming (docs/41): reveal replay states its convention
  (`mech-replay-v2` shared, or Lab-provisional named as such); never compare
  across conventions unnamed. Account R stays $P&L/$300.
- Response geometry via `lib/chart-svg/drag-handles.ts` (below); premise/notes
  verbatim, agent interpretation stored separately; no-trade/wait first-class.

## Chart-svg gaps: landed in this prep (all opt-in, defaults unchanged)

| Gap (docs/40) | State before | Now |
|---|---|---|
| Forming-bar hollow | absent | `forming_bar_elapsed_minutes` (0 < e < bar length, validator-enforced): last candle hollow dashed body+wick, volume hollow, header `forming 3m/5m`, `class="forming-bar" data-elapsed-minutes` |
| Known-at level origin | extent `from/to` existed (W25 F1) but unnamed, no origin mark, could draw before knowable | `known_at` on explicit levels, shelves, canonical `{key}`: sets `from` when absent, `from < known_at` refused, hollow origin dot `class="level-origin" data-known-at` when origin is in-window; merged levels claim origin only when every member states it (latest wins); resolution carries it (`levelsFromPayload`) |
| Weekly VWAP layer | existed but identical style to session VWAP, unlabeled, warm-up points clamped to left edge painting a flat segment | hairline dashed (session stays solid 1.5), tiny `wVWAP` label (`wVWAP~` when engine flags partial coverage), pre-window points seed but do not draw (overnight VWAP gets the same clipping) |
| Drag handles | absent | `lib/chart-svg/drag-handles.ts` pure contract (below) |
| Decision time | absent | `decision_at` in `[from,to)`: dashed marker + tiny `decision` label, `data-decision-at` |

Tests: `lib/__tests__/chart-svg-scenario.test.ts` (7 tests).

## Drag-handle contract (`drag-handles.ts`)

Pure, no DOM/React — route owns pointer events + overlay rendering, this owns
meaning: `buildHandles(geometry, scale)`, `hitTest` (10px grab band,
deterministic tie-break entry→stop→target), `applyDrag`/`nudge` (tick-snap,
**never clamp or swap**: crossed stop/target reported as issues, user's
numbers kept), `geometryReadout` (points/ticks/R). Handles independently
optional; no-trade/wait answers carry none. Overlay must render handles at
`yForPrice` on the same scale the SVG used and re-render the position box from
the same geometry — one geometry object, two views, no drift.

## Known remaining gaps (route build must close or name)

1. ~~Cluster-shelves path drops extent+known_at.~~ Closed 2026-12-13:
   `ClusterLevelInput` carries the extent; a clustered shelf/line takes the
   joint extent (latest member origin/start, earliest end; origin claimed
   only when every member states it), and members that never coexist in
   time stay separate lines instead of merging.
2. ~~Canonical level `known_at` is caller-supplied.~~ Closed 2026-12-13:
   the levels engine stamps `known_at` per computed level (prior-session
   values at their window close, opens/ADR at their bar, overnight/week
   extremes at their forming bar's close, pivots at max(prior close,
   settlement availability); unstated availability = absent, never guessed).
   The agent levels payload carries it, resolution lets the server stamp
   override any caller claim and refuses a `from`/`to` that would draw the
   level before it was knowable.
3. ~~Multi-timeframe causal alignment is the route's assembly job.~~
   Closed 2026-12-13: `lib/scenario/causal-alignment.ts` states one
   `decision_at` per timeframe (closed on a bar boundary, forming inside
   its bar, with the chart fields to spread into each card), and the chart
   pipeline enforces it — bars after the decision and the completed bar
   containing it (future-tainted OHLC) never render, canonical levels
   resolve no later than the decision, and a stated forming bar is
   synthesized from the closed 1m bars inside it or refused can't-tell
   when those minutes are not all present. Tests:
   `lib/__tests__/scenario-causal-alignment.test.ts`.
4. ~~OpenAPI chart doc does not yet describe the new chart fields.~~
   Closed 2026-12-13: `CHART_DOCUMENT_SCHEMA` describes every field the
   validator accepts (decision_at, forming_bar_elapsed_minutes, levels_at,
   level_keys, cluster_shelves, the extra indicator layers, and
   from/to/known_at extents on key levels, explicit levels and shelves),
   and `lib/__tests__/chart-openapi-parity.test.ts` pins schema keys to the
   validator's exported key lists so a CLI wrapping this API cannot be
   silently behind the document again.
5. Render→look at phone width: agent pass done 2026-12-13 on a synthetic
   decision-cut specimen (15m+5m stacked, 390px, VWAP+bands, levels, volume,
   forming bar). Fixed from the look: header subtitle collided with the VWAP
   legend (now compacts at narrow width), decision label hid behind a level
   pill (now pane-bottom), decision marker sat at bar center (now exact
   elapsed fraction). Still Chris's eyes before any pack: forming bar reads
   as a small hollow box detached from price action, explicit-level labels
   sit right-edge with loud price pills (canonical route levels may differ),
   a 15m card needs a pre-RTH start or its candles are chunky context-free.

## Explicitly not done here

No `app/scenario` route, no tables/migration, no pack generation, no deploy,
no journal writes, no live data. Next step is Chris's call: build the thin
route on the VM/tailnet per docs/40, or eyeball a specimen card first.
