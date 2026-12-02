# Chart grammar refinement — 2026-12-02

Owner's words, refining the grammar pass (PR #332) the same morning: "dashed lines for levels, light
zones, little letters, turquoise settlement (pdc fallback)". Four refinements to the SVG renderer
(lib/chart-svg/), styling only: no geometry, no API, no data model, no new level types.

## The four refinements as implemented

- **Dashed lines for levels.** Level rays now take one dash, `LEVEL_DASH = "7 4"` in layers.ts,
  whatever the level's role or truth class. The old role-based dash variation (resistance "7 4",
  support solid, adr "2 3 7 3", neutral "1.5 3.5" — the retired `DASH` record) is gone: colour
  carries role, so the dash no longer has to. Zone edge lines, shelf edges, position lines, the
  stepped stop path, entry/exit marks, VWAP and EMA are untouched.
- **Light zones.** One shared wash: `ZONE_FILL_OPACITY = "0.1"` in layers.ts. Position zones
  0.18 -> 0.1 and shelves 0.16 -> 0.1 now interpolate the same constant, so the two zone kinds can
  never drift apart again. Zone edge lines stay hairline (0.75).
- **Little letters.** Level labels 9px/500 @ 0.85 -> 8px/400 @ 0.75, still end-anchored at the
  right edge above their ray. Position labels (the shared helper behind STOP/TARGET, LONG/SHORT,
  EXIT, PART and the stop-path price) match: 9px/500 @ 0.85 -> 8px/400 @ 0.75. Annotation plate
  text 9.5 -> 9px with NOTE_CHAR_PX 5.7 -> 5.4 following the font; plates, their 0.92 bg fill and
  the collision stepping are unchanged — legibility is the floor and the plate still guarantees it.
- **Turquoise settlement (PDC fallback).** theme.ts gains a `settlement` slot on SvgTheme:
  **#4FB3A9** (dark) / **#2A7F76** (light). In `levelColor`, a neutral-role level whose merged
  name matches the settlement family — `/\b(pdc|settle|settlement|3\s*pm\s*close)\b/i`, the same
  naming chart-levels.ts uses (Q-7) — paints turquoise instead of grey. PDC is the settlement
  fallback, so the prior day close reads turquoise too, as do "Settlement", "Settle", "3 PM Close"
  and "PDC (proxy)". Everything else neutral stays grey: PP, POC, opens. Resistance red and
  support green are unchanged, and the ADR name-split is untouched. Why the name decides:
  settlement-type levels arrive with role `neutral` (ChartLevelInput carries no key), so — exactly
  like the ADR bands — the merged name is what picks them out of their bucket. A settlement name
  merged into a resistance/support/adr-priced group still takes that group's colour (role rank
  decides the merged ray first), same as before.

## The one judgment call: dashed levels vs truth styling

docs/35 §5 gave line style to truth (verified solid / plan dashed / hypothetical dotted). The
owner's "dashed lines for levels" wins for the level default — stated plainly so he can override:
**verified and plan level rays both render dashed ("7 4"); hypothetical level rays stay dotted
("2 3") plus their HYP tag, so invented levels still stand apart.** Annotation-class levels dash
too (they keep their muted colour and ✎ marker). This applies to level rays only: position lines
keep the full truth styling (TRUTH_DASH untouched — a verified position is still solid, a
hypothetical position still dotted + HYP). The W14-C2 level-truth test was updated to pin the new
rule; its position-truth assertions stand unchanged.

## Fixtures regenerated (deliberate, UPDATE_GOLDEN=1, diffs inspected)

- fixtures/chart-svg/golden.svg
- fixtures/chart-svg/example.svg

The diff contains only: shelf fill 0.16 -> 0.1; position zone fill 0.18 -> 0.1; level rays'
role dashes ("1.5 3.5", "2 3 7 3") -> the uniform "7 4"; level and position labels 9/500/0.85 ->
8/400/0.75; note text 9.5 -> 9 with plate widths narrowing (char advance 5.7 -> 5.4). No candle,
scale or position geometry changed — every x/y coordinate is identical.

## Tests

- lib/__tests__/chart-svg-grammar.test.ts updated where it pinned PR #332 values, and extended:
  zone/shelf fills pin the shared 0.1; STOP pins 8px @ 0.75; levelColor pins the turquoise hex
  itself (#4FB3A9), PDC / Settlement / PDC (proxy) / 3 PM Close -> turquoise, PP and POC -> grey,
  light palette following; the PDC ray and label render turquoise; level labels pin 8px/400/0.75;
  note text pins 9px; the truth test now pins verified dashed, plan dashed, no-truth dashed, and
  hypothetical dotted + HYP.
- lib/__tests__/chart-svg-visual.test.ts: reward-zone opacity pin 0.18 -> 0.1.
- lib/__tests__/chart-svg-w14-c2.test.ts: the level-truth test's verified assertion now expects
  the dashed ray, with the override noted in a comment; plan/hypothetical/annotation assertions
  unchanged.

Targeted run: chart-svg, chart-svg-visual, chart-svg-grammar, chart-svg-w13, chart-svg-w14,
chart-svg-w14-c2, chart-svg-w14-c2-png, chart-indicators, chart-export, chart-chrome, chart-levels —
103 pass / 0 fail. Typecheck clean. check:file-length: layers.ts 337, theme.ts 77 — both under
the 450 target. Full suite not run (lane discipline — the authoritative gate is Tappy's).

## Left out, deliberately

- **Shelf label text** (10px/600 head, 9.5px constituents) and **off-scale badge/note text**
  (10px/600) keep their sizes: the refinement named level labels, position labels and note plates,
  and badges are edge markers with prices, not right-edge labels (same call as PR #332).
- **Price pills and axis text** unchanged — they are the axis, not labels on the chart.
- Shelves keep their amber hue (the shelf model still carries no role — PR #332's note stands).
- The interactive lightweight-charts palette (lib/chart-paint.ts) is untouched, as in PR #332.
