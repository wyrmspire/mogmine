# Chart grammar pass — 2026-12-02

Owner's words, from his own TradingView chart: "i really like opaque zones and little text and finest
lines" and "its green for support red for resist". This pass aligns the SVG renderer (lib/chart-svg/)
to that grammar. Styling only: no geometry changes (the 2026-12-01 candleBodyWidth work stands), no
API or data-model changes, no new level types.

## The grammar as implemented

- **Opaque flat zones, no hatching.** The diagonal `mm-hatch` pattern is deleted (defs in render.ts,
  the overlay rect in layers.ts). Position zones are one flat fill each: fill-opacity 0.14 -> 0.18 so
  the zone keeps a solid read now the hatch is gone. Shelves: one flat fill, 0.13 -> 0.16. Zone edge
  lines are hairlines (below). Risk/profit hues are unchanged (CHART_TOKENS.zone): a short's stop zone
  above entry is the red-family risk fill, its target below the green-family reward fill; longs mirror.
- **Finest lines.** Level rays 1.25 -> 0.75 stroke-width; shelf edge lines and position-zone edge
  lines -> 0.75. Candles, VWAP and EMA weights are untouched. The entry line and the stepped stop
  path keep their weights: they are the trade's own marks, not structural lines.
- **Little text.** Level labels: 10px/600 -> 9px/500 at fill-opacity 0.85, still end-anchored at the
  plot's right edge (x = right - 6) just above their ray; the label text is the level's existing name,
  unchanged. Position labels (STOP <price>, TARGET <price>, and the shared label helper behind
  LONG/SHORT, EXIT, PART): 9.5px/700 -> 9px/500 at fill-opacity 0.85; STOP/TARGET were already at
  their zone's right edge and stay there. Annotation plates slimmed, legibility kept: text 10.5 ->
  9.5px, plate height 18 -> 15, padding 4 -> 3, border stroke-opacity 0.45 -> 0.3, plate fill still
  bg at 0.92; NOTE_CHAR_PX 6.3 -> 5.7 follows the smaller font. Shelf head text 10.5/700 -> 10/600.
- **Colour = role.** `levelColor(theme, role, names)` in theme.ts resolves the paint for level rays,
  labels, gutter pills and off-scale badges. Truth keeps its own channel: TRUTH_DASH is untouched, so
  a plan-truth resistance level renders dashed AND red; verified solid, hypothetical dotted + HYP,
  annotation-class still muted grey regardless of role.

## Role -> colour mapping (explicit, in theme.ts levelColor)

| Level | Arrives as | Paint (dark / light) |
| --- | --- | --- |
| PDH, ONH, R1, R2, Wk high, RTH high (highs, pivots' resistance) | role `resistance` | red #D96C64 / #BC443B |
| PDL, ONL, S1, S2, Wk low, RTH low (lows, pivots' support) | role `support` | green #5FA271 / #2F7D4F |
| ADR High, ADR inner high | role `adr`, name reads "high" | red (as resistance) |
| ADR Low, ADR inner low | role `adr`, name reads "low" | green (as support) |
| PDC / settlement, PP, RTH open, 3 PM close, Globex open, POC | role `neutral` | grey #9CA3AF / #6B7280 |
| ADR band whose name reads neither way (or both) | role `adr` | neutral grey — never guessed |

Why the name decides for ADR: ChartLevelInput carries { price, label, role } — no key — and upstream
`levelRole` (lib/chart-levels.ts) files both ADR bands under the single role `adr`. The renderer
therefore splits `adr` on the merged level's name(s) (word-boundary "high" / "low"). The old palette
(orange resistance, blue support, amber ADR) is replaced in both themes.

## Fixtures regenerated (deliberate, UPDATE_GOLDEN=1, diffs inspected word-by-word)

- fixtures/chart-svg/golden.svg
- fixtures/chart-svg/example.svg

The word-level diff contains only: hatch pattern + hatch rects removed; level colours blue/orange/
amber -> green/red (golden's merged "PDH / ADR High" ray, label and pill go amber -> red via the name
rule); level rays 1.25 -> 0.75; level/position label sizes and weights down with fill-opacity 0.85
added; zone fills 0.14 -> 0.18; shelf fill 0.13 -> 0.16 and head 10.5/700 -> 10/600; note plates
18 -> 15 high with narrower widths and 9.5px text. No candle, VWAP, EMA or scale geometry changed.
Yesterday's chart-svg-visual.test.ts zone-opacity pin moved 0.14 -> 0.18 with the fill.

## Tests

New lib/__tests__/chart-svg-grammar.test.ts (7 tests): stop zone renders flat (no `<pattern>`, no
mm-hatch) for long and short; levelColor mapping table incl. merged names and the never-guess cases;
high red / low green / settlement neutral on ray and label; labels at the right edge at 9px/500/0.85;
plan-truth resistance dashed AND red, verified solid AND red; slimmed annotation plate; flat shelf
with hairline edges.

Targeted run: chart-svg, chart-svg-visual, chart-svg-grammar, chart-svg-w13, chart-svg-w14,
chart-svg-w14-c2, chart-svg-w14-c2-png, chart-indicators, chart-export, chart-chrome —
91 pass / 0 fail. Typecheck clean. check:file-length: theme.ts 64, layers.ts 328, render.ts 221 —
all under the 450 target (the 10 over-target files are pre-existing and untouched). Full suite not
run (lane discipline — the authoritative gate is Tappy's).

## Left out, deliberately

- **Shelves keep their amber hue.** ChartShelfInput is { low, high, label, constituents } — no role
  or kind — and role was not inferred from price position. If shelves ever carry a role, levelColor
  is the one place to wire it.
- **Off-scale level badges** keep their 10px/600 text (they are edge markers with prices, not
  right-edge labels); their colour now follows the same role map.
- **Entry line and stop path weights** unchanged (see Finest lines).
- The interactive lightweight-charts renderer (lib/chart-paint.ts tokens) is untouched; this pass
  covers the SVG renderer only. Note the SVG level palette no longer matches the app chart's
  orange/blue level palette — a deliberate consequence of the owner's grammar for rendered charts;
  aligning the interactive chart is a separate call.
