# 32 — Analytical Workbench, capability registry and the shared chart document

Status: **proposal** (2026-12-01). Not approved for implementation. Roadmap items `RM-X1`–`RM-X8` (ROADMAP Track X). Incoming ideas from planning conversations are appended to §9 until they are folded into a section above it.

Workbench direction grows by demonstrated need from agent experiments, not by construction in advance; it remains deferred until real use shows which capability is worth building.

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

## 7b. Agentic charting: the agent operates a visual instrument (revised 2026-12-01)

Source: "Agent Charting API & SOPs" research (24 pp.), as summarised by the owner's GPT review; the PDF itself has not been read in this repo, and some of its codebase references predate W11/W12. Treat its numbers as **testable defaults**, not laws.

**Principle.** The agent decides *what the chart must communicate* (what to investigate, emphasise, compare). MogMine owns market truth, indicator math, geometry, framing and safe rendering. We are building a visual analytical instrument an agent knows how to operate, not an SVG exporter.

**What exists after `MM-W12`** (verify before relying): `lib/chart-svg/` — `ChartDocument` + validator, deterministic `renderChartSvg` (candles, volume overlay/pane, session VWAP, EMA, levels, shelves, positions, annotations, axes, themes), `POST /api/v1/charts/render` (geometry only from archived candles, read scope). Still separate from the `docs/15` `Mark[]` display list.

**Target architecture**

```
agent intent ─▶ semantic chart spec ─▶ chart compiler ─▶ SVG (hands) ─▶ PNG + layout telemetry (eyes) ─▶ bounded refine ─▶ deliver / save
                (framing, timeframes,   (canonical data, indicator math,
                 anchors, emphasis,       coordinate mapping, framing,
                 annotations)             collision avoidance, design tokens)
```

1. **Three levels of control**, all on verified data and deterministic geometry:
   - *Automatic* — "chart this trade / this session"; MogMine picks everything.
   - *Directed* — the agent chooses windows, timeframes, indicators, levels, emphasis, annotations, framing preferences.
   - *Composed* — multi-chart investigations and comparisons ("my last three stops placed between levels, side by side, highlight the pre-entry move"). No fixed list of coaching modes.
2. **Semantic anchors, not pixels.** Primitives in trading language, built on the `Mark[]` grammar: level ray, price shelf, range measurement, price movement, position box, time window, event callout, counterfactual. Anchors reference a bar time, a level id, a trade event or a record — never raw coordinates.
3. **Framing intelligence (testable defaults).** ~4 px/candle for execution views, ~2.5 px/candle for dense session views; keep core price action ≥ 50% of vertical range; distant levels become off-scale directional badges; split into two charts when one timeframe can't tell the story. Routine mobile coaching stays compact (≤ 2 panels); research reports and weekly reviews may use more.
4. **Eyes.** Every render returns layout telemetry (pixels/candle, price-range compression, collisions, dropped labels with reasons — an intentionally omitted low-priority label is not a failure) and a PNG preview the agent can actually inspect (inline/base64, not only a signed URL). Loop: render → read telemetry → look at PNG → at most N bounded corrections.
5. **Render manifest** stored with every saved chart: data source, data cutoff, calculation versions, chart parameters, evidence refs. A chart can be re-rendered identically later.
6. **Truth classes on the chart.** Visually distinct: confirmed evidence, the plan, hindsight, hypothetical/counterfactual.
7. **Privacy and sealing.** Shield removes dollars/size from SVG source, metadata, telemetry and filenames, not just visible labels. Sealed Practice charts contain nothing after the cursor — including hidden elements and scale/extent calculations.
8. **SOPs and learning.** Publish the initial charting SOPs through `/api/v1/guide`; agents then accumulate charting knowledge as memories (operational, visual preference, analytical, presentation, failure, strategy), e.g. "trader prefers volume below price". Schemas and deterministic rules stay authoritative.
9. **Evaluation** on five separate axes: truth, relevance, framing, craft, coaching value (a beautiful chart can still be pointless).

**Connections.** Saved charts attach as evidence to journal entries, plans, Playbooks, weekly reviews and memories (private attachment store).

**First end-to-end slice (proposed `MM-W13` candidate):** ask the agent to explain one recorded trade → `trade_id` render from the archive with framing defaults → PNG + telemetry back to the agent → semantic annotations → save SVG + manifest as an attachment on a journal reflection. Packages: (a) trade-anchored chart spec + compiler on `Mark[]`, (b) framing + collision telemetry, (c) PNG preview, (d) manifest + save-as-attachment (needs an attachment owner beyond plans), (e) Shield/sealed-Practice audit of the artifact, (f) initial SOPs in `/guide`.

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
- 2026-12-01 — "Agent Charting API & SOPs" research (via GPT review): semantic compiler, framing defaults, telemetry + PNG eyes, manifest, three control levels, visual vocabulary, charting memories. Folded into §7b; PDF not in repo.
