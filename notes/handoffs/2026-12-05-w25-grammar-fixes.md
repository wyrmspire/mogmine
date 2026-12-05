# Wave 25 grammar fixes — candles on top, borderless candle bodies, value area as lines

## The owner's words (2026-12-05, on the Wave 25-A package render)

> "the candles should be on top and don't need borders also vah and val dont need to be a zone"

**Correction, issued before implementation began:** "don't need borders" refers to the
**candles**, not the zones. Candle bodies must not carry border/outline strokes. Zones
**keep** their borders — no zone or shelf edge stroke was removed anywhere in this lane
(verified below). The first brief's reading (strip zone borders) was wrong and was never
implemented.

## What changed

### 1. Paint order — candles on top (`lib/chart-svg/render.ts`, `lib/chart-svg/layers.ts`)

The plot now paints, bottom to top:

1. Grid, time axis, volume (unchanged, below the plot group)
2. Shelf washes with their hairline edges and labels (`shelvesLayer`)
3. Indicator zones and lines (`indicatorLayers`): settlement-zone and opening-range fills
   with their edge lines, weekly/overnight VWAP lines, the value-area rays
4. Position zone fills alone (`positionZonesLayer`, new — see below)
5. Level rays (`levelsLayer`'s new `linesSvg`)
6. VWAP band paths, the VWAP line, EMA lines (moved up from after the candles)
7. **Candles**
8. Marks, after the plot group: level names, pills and off-scale badges (`levelsLayer`'s
   `svg`), then position lines/markers/labels (`positionsLayer`), then annotations

Judgment calls, stated: the position stop/target **edge lines stay in the marks pass** —
they are the position's own truth-styled lines (docs/35 §5 dash channel), not zone borders;
only the fills moved under the candles. Level **names** ride with the pills and badges as
marks so the little right-edge text is never painted over by a candle body. Zone labels
(shelf, OR, SETTLE) stay with their zone units, exactly where they painted before this lane.

To make the split, `levelsLayer` now returns `linesSvg` (rays) separately from `svg`
(names/pills/badges), and the position zone fills moved out of `positionsLayer` into the
new exported `positionZonesLayer`, whose geometry mirrors the old `zone()` spans exactly
(same x span: entry→exit or right edge; same y span: entry→stop / entry→target).

### 2. Candle bodies are fill only (`candlesLayer` in `render.ts`)

Removed the body outline stroke (the up/down border from `FILLED_CANDLE_DIRECTION_CUES`,
applied when the body was ≥ 4 px wide). Bodies are a plain `fill` rect now; wicks are
unchanged (body colour, same widths). The theme's `upBorder`/`downBorder` slots remain —
the interactive chart's tokens are untouched; the SVG candles simply no longer use them.

### 3. VAH/VAL are lines, not a zone (`indicatorLayers` in `layers.ts`)

The value-area layer no longer draws the shelf-coloured wash between VAH and VAL. VAH,
POC and VAL draw as level-style rays across the session span: 0.75 wide, the shared level
dash (`7 4`), role colours via `levelColor` — VAH resistance red, POC neutral grey, VAL
support green — with the usual little right-edge labels (8 px, muted, halo'd). This
supersedes Lane A's "POC/VAH/VAL lines and a shared light shelf wash": the lines stay,
the wash goes, per the owner's words above.

### Not changed

- Zone/shelf borders: shelves keep both hairline edges; the opening range and the
  settlement zone keep their fill + both edge lines + labels, byte-for-byte as before.
- Indicator math: `lib/session-indicators.ts` untouched; no engine numbers moved.
- `lib/chart-svg/document.ts`: no document-shape change.

## Files changed

- `lib/chart-svg/render.ts` — paint order, borderless candle bodies.
- `lib/chart-svg/layers.ts` — value-area rays, `positionZonesLayer`, `levelsLayer` split.
- `lib/__tests__/chart-svg.test.ts` — the candle-border pin rewritten to the new grammar;
  golden snapshots regenerated (`UPDATE_GOLDEN=1`, the sanctioned mechanism).
- `fixtures/chart-svg/golden.svg`, `fixtures/chart-svg/example.svg` — regenerated.
- `lib/__tests__/chart-svg-grammar.test.ts` — three new tests (below).

## Verification

- Targeted suites: **138/138 pass** — `chart-svg*.test.ts` (incl. grammar, visual, W13,
  W14, W14-C2 PNG, W15, W18), `indicator-engine-package`, `session-indicators`,
  `chart-indicators`, `ema`.
- New grammar tests pin the corrections so they cannot silently regress: a paint-order
  assertion (shelves, position-zones, level-lines, VWAP, EMA all index before
  `class="candles"`; level marks, position marks and the STOP label after), a no-stroke
  assertion over every candle body rect, and a value-area assertion (no `<rect>` in the
  group; VAH/POC/VAL strokes are the resistance/neutral/support theme colours).
- The pre-existing shelf test ("shelves are flat with hairline edges") passes unchanged —
  the receipt that zone borders were kept.
- `npx tsc --noEmit` exit 0; ESLint on touched files exit 0; `git diff --check` clean.
- `npm run check:file-length` exits 0 (advisory). `lib/chart-svg/layers.ts` grows
  445 → 475 lines, over the 450 target: justified — the wash pass is a separate exported
  builder in the layer-family file; splitting it into a new module would scatter the
  layer builders that share `LayerCtx`, the theme helpers and the zone constants.
  `render.ts` is 265 lines.

## Follow-ups named, not done

- The interactive chart (`lightweight-charts`) still draws its own candle style; this
  lane is the SVG easel only, as briefed.
