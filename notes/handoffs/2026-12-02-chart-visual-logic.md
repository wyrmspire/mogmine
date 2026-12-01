# Handoff — chart visual-logic pass (2026-12-02)

Branch `fix/chart-visual-logic` off `origin/main` 9f1262f (W14 merge). Trigger: the owner inspected a
production PNG of the stored-trade chart for trade-20261124-a (960×560, 18 bars, 5m; short 7218, stop
7241.50, target 7163, exit 7165) and found three layout defects. Geometry/layout/rendering only: no API,
no data-model, no resolve.ts/indicators.ts changes.

## 1. Bars floated in space → adaptive body width

Root cause: `candlesLayer` capped body width at 14 px (`Math.min(14, step * 0.72)`), so any window sparser
than ~19 px/bar drew slivers.

Rule (new `candleBodyWidth(step)` in `lib/chart-svg/geometry.ts`):

```
bodyW = clamp(step * 0.72, min 1, max 48)
```

- The 0.72 share leaves a gap at every pitch above ~1.4 px, so neighbouring bodies never touch; below that
  the 1 px floor applies (nothing narrower exists) and bodies may touch — unchanged from before at density.
- The 48 px cap keeps a near-empty window from turning one candle into a billboard.
- Reference case: pitch 49.33 px → body 35.52 px (was 14).
- Volume bars use the same helper (previously an uncapped `step * 0.72`; now capped at 48 too).

## 2. No TP zone → the stored trade's target now reaches the renderer

Root cause was **not** the zone drawing: `positionsLayer`'s `zone()` already drew the reward zone
(fill + edge line + `TARGET <price>`, truth-class dashes applied) whenever a position carried a target —
the golden fixture proves it (`TARGET 6006.00`). Stored trades never supplied one: trade-20261124-a's
record has `planned_target_price: null` and carries its target as `target_price: 7163` (written through
the agent API; the journal read returns the raw record, so the field is present at runtime but untyped),
and `tradeToPosition` read only `planned_target_price`.

Fix (new `tradeTarget()` in `lib/chart-svg/trade.ts`), first hit wins:

1. `planned_target_price` (canonical),
2. the record's `target_price` (read defensively off the raw record),
3. the first `partial_targets` entry's price.

Primary target only: partial targets beyond the first get no zone. Zone rendering itself is unchanged —
reward-tinted rect between entry and target spanning entry→exit, `TARGET <price>` label, verified-class
solid line for stored trades. Shield keeps the zone (a target price is not dollars or size) while still
stripping partial-exit quantities; both pinned by tests.

## 3. Annotations buried → backing plate + deterministic step-aside

`annotationsLayer` (lib/chart-svg/layers.ts) in-scale notes now render:

- Always on an **opaque plate**: chart-background fill at 0.92 opacity, note-colour border at 0.45,
  4 px horizontal padding, 18 px tall, drawn above the zones (annotations already painted last).
- **Collision handling** against the position-zone rectangles (new `positionZoneRects()` in layers.ts,
  fed through `LayerCtx.zones` from render.ts) and, for near spots, the anchor bar's wick span
  (`LayerCtx.barSpanAt`). Candidates in a fixed order: above the anchor, below, a plate-height further
  above, further below, then above/below on the anchor's other side. Near candidates must clear zones
  **and** the anchor bar's span; far/flip candidates only the zones (the plate may cover other candles —
  that is what it is for). The flip-side spots are what save a note anchored on a zone boundary — a
  short's entry has zones both ways; the reference note now plates to the left of the entry, before the
  zones start. If nothing clears, the plate stays at the default spot clamped into the plot.
- A thin **leader line** (`class="note-leader"`) ties a moved plate back to its anchor dot.
- Purely positional — same document, same layout, byte-identical repeats (pinned by test).
- Off-scale notes (edge badges) are unchanged.

## Fixtures regenerated

- `fixtures/chart-svg/golden.svg` and `fixtures/chart-svg/example.svg` via `UPDATE_GOLDEN=1` on
  chart-svg.test.ts. Line diffs inspected by hand: only candle/volume widths and the annotation group
  changed; STOP/TARGET labels and all other layers intact. No other fixture pins chart bytes — the w13,
  w14, w14-c2 and w14-c2-png suites pass unmodified.

## Tests

New `lib/__tests__/chart-svg-visual.test.ts` (7 tests): the width formula and its clamps; sparse-vs-dense
rendered body widths; target resolution order; TARGET zone for a stored trade and for a positions[] entry,
Shield keeping the zone and stripping size; the reference-case note (plate + leader + byte-identical
repeat); a clear note (plate, no leader).

Targeted run (all six chart-svg suites): **64 pass / 0 fail**. `npm run typecheck`: clean.
File lengths (target 450, all under): geometry.ts 87→99, render.ts 210→221, layers.ts 251→329,
trade.ts 66→82.

## Left out / notes for the gate

- The full suite was not run here (per lane discipline) — Tappy runs the authoritative gate.
- `target_price` is read off the raw record because the typed model omits it; if the record model ever
  adopts it canonically, `tradeTarget` simplifies to a typed read.
- The position's own LONG/SHORT entry label still uses halo text rather than a plate — it was not one of
  the owner's findings, so it is untouched.
- Worktree note: `~/mogmine-visual/node_modules` is a symlink to `~/mogmine/node_modules` (the lane
  worktree pattern); the branch was created by the previous attempt and reused.
