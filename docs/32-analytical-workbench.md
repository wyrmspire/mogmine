# 32 — Analytical Workbench, capability registry and the shared chart document

Status: **proposal** (2026-12-01). Not approved for implementation. Roadmap items `RM-X1`–`RM-X8` (ROADMAP Track X). Incoming ideas from planning conversations are appended to §9 until they are folded into a section above it.

Source: the external review of the `MM-W11-PC` diff (2026-12-01) and the owner's idea of an **SVG tool in the agent API**, so an agent can express chart ideas drawn from trades, playbooks, daily reviews, Practice passes and drills.

## 1. The idea

Until now MogMine collects evidence and analyzes it with fixed, built-in calculations. The Analytical Workbench makes the **analysis itself extensible**: new questions about trading ("are my stops too tight?") get a natural place to be measured, investigated, drawn and remembered without a full development wave each time.

It is **not a fourth workspace**. It is shared infrastructure used by the journal, charts, Practice, Strategy Lab, Playbooks and agents.

```
Evidence            Candles · Volume · Levels · Trades · Plans · Reviews · Reasoning
   ↓
Workbench           observations · recipes · charts/overlays · assessments · experiments
   ↓
Knowledge           findings · memory · development goals · Playbook refinements
```

## 2. Ground rules

1. **Audit before building.** Strategy Lab primitives, indicators, `lib/agent/levels.ts`, excursion calculations, discretionary-call grading, the trade document (`docs/15`) and chart overlays may already cover much of this. `RM-X1` inventories them first.
2. **No new mandatory trade fields.** Observations are computed or asked for when relevant.
3. **Keep four kinds of statement apart.** Every observation carries one of:
   - `computed` — a deterministic calculation (stop is 7 pts, 0.32 × ATR);
   - `trader` — the trader's stated intention or reason (stop above overnight high);
   - `candidate` — a classification that may be wrong (pullback after rejection);
   - `agent` — an interpretation by an agent (management needs investigation).
4. **No lookahead.** Practice and Lab calculations only see data available at the cursor/decision time (dual clock, `docs/30`).
5. **Versioned and reproducible.** A result records capability id, version, parameters, inputs and data cutoff.
6. **No arbitrary code on the production server.** Agents compose and configure; new primitives arrive through normal development.

## 3. Observation vocabulary (first candidates)

| Capability | Observes |
| --- | --- |
| Level context | nearest levels above and below price |
| Shelves | clusters of levels in one area, keeping every constituent level (§4) |
| ADR context | typical range, range consumed, projections (§5) |
| Stop location | distance vs swings, shelves, VWAP, ATR |
| Target location | next opposing level/shelf and obstacles in between |
| Impulse / pullback | displacement, speed, relative volume, retracement depth and duration |
| VWAP behavior | reclaim, rejection, acceptance, extension |
| Management | stop/target changes vs original intention; planned vs actual exit |
| Opportunity | setups seen and decisions not to trade |
| Regime | rotational, trending, compressed, expanding |

None becomes a score until evidence shows it matters.

## 4. Level shelves

A shelf is a price area where several independent levels agree (e.g. ADR projection + overnight high + prior-day VAH). It keeps its constituents, so we can ask whether trades behave differently around particular kinds or counts of levels. **Do not assume more constituents means a stronger shelf** — that is a research question.

## 5. Configurable ADR

ADR is a capability with explicit parameters, not a single line: lookback length, session definition (RTH / full), handling of incomplete sessions, and anchor convention (open-centred, from low, from high). Each use records its convention so we can later learn which conventions were useful. Historical use is cut off at the decision time.

## 6. Capability registry and agent extensibility

A discoverable, versioned registry, e.g.:

```json
{
  "id": "stop-location", "version": 1, "status": "experimental",
  "description": "Measure initial stop placement relative to structure",
  "inputs": ["trade", "market_context", "levels", "volatility"],
  "parameters": { "atr_period": 14, "shelf_tolerance_ticks": 4 },
  "outputs": ["stop_distance_points", "stop_distance_atr", "nearest_shelf", "distance_beyond_shelf"]
}
```

| Level | An authorized agent can… | Through the API? |
| --- | --- | --- |
| 1 Discover | list capabilities, inputs, outputs | yes |
| 2 Execute | run an approved capability on evidence | yes |
| 3 Configure | change permitted parameters | yes |
| 4 Compose | combine observations into a recipe | yes |
| 5 Evaluate | compare a recipe against history | yes |
| 6 Promote | propose a recipe for regular use (trader confirms) | yes |
| 7 Extend | propose a new primitive | no — development process |

## 7. Shared chart document and SVG renderer (the "SVG tool")

**Goal:** an agent can produce a chart that illustrates an idea — a stop-placement study, several historical examples side by side, a shelf map, a Playbook illustration, a weekly-review figure — as a portable SVG built from real data.

- **One chart document, two renderers.** A structured description (OHLCV, volume, indicator series, levels, shelves, position overlays, annotations, theme) drawn by:
  - the existing interactive Lightweight Charts engine (kept), and
  - a new deterministic, server-side **SVG renderer** for portable output.
- **Start from what exists.** `docs/15` already defines a display list (the render grammar) for trades; the chart document should extend it rather than replace it.
- **Geometry comes from data, never from the model.** The agent supplies *what* to show (instrument, window, which trades/levels/observations, annotations, layout); MogMine computes every coordinate from archived candles. No image generation for financial charts. The agent cannot draw a candle that didn't happen.
- **Volume** is time-aligned with candles, as an overlay or its own pane.
- **Visual language** follows the app's palette and chart rules (filled candles, colour-blind-safe, `docs/27` DS standards). `Untitled.svg` (the stop-placement sketch) is inspiration only.
- **Possible API shape (to design in `RM-X4`):** `POST /api/v1/charts/render` taking a chart document and returning SVG; optionally saving it as an attachment on a plan, review, trade or Playbook via the private attachment store (`RM-P2`).
- **Uses:** agent-written reviews, Playbook examples, comparison grids ("my last 10 stops"), Practice debriefs, export/share.

## 8. How it compounds (worked example: "are my stops too tight?")

1. **Journal** — the trader notes stops keep getting hit before the move.
2. **Workbench** — measure stop distance, structure, ATR and later excursion.
3. **Strategy Lab** — test alternative placements with sizing held constant.
4. **Practice** — deliberately practise structural invalidation.
5. **Development** — set a measurable weekly objective.
6. **Memory** — keep supported findings and rejected explanations.
7. **Trading** — check whether the change holds up under real pressure.

## 9. Incoming notes

Append dated notes here (planning chats, agent proposals about the SVG tool, etc.). Fold them into the sections above when they are agreed.

- 2026-12-01 — Owner: exploring an SVG tool in the API so agents can express chart ideas from entries, Playbooks, daily reviews, Practice and drills. Captured as §7 / `RM-X4`.
