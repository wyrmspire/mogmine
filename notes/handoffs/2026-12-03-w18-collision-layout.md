# Wave 18 — cross-layer collision layout for the SVG chart

One layout discipline for the whole SVG chart, in priority order: position truth labels are
fixed, level names/pills resolve next, annotation plates resolve against everything and drop
(lowest-priority, latest first) rather than print over text.

## Diagnosis (verified on main a69dfa9 before designing)

- Annotations (`annotationsLayer`) tried 6 fixed spots avoiding position zone rectangles and
  the anchor bar's wick span, but the no-spot fallback clamped the plate back beside the
  anchor — over whatever was there. Plates ignored other plates, level name labels, off-scale
  badges, and the position layer's STOP / TARGET / EXIT / side / PART labels.
- Level name labels (right edge, 8 px) were drawn at their ray's height with no resolution at
  all: two levels a tick apart printed over each other, and a name could sit on a STOP label.
- Correction to the wave brief: in the SVG pipeline the level pills are stacked by an inline
  routine inside `levelsLayer`, not by `lib/label-stack.ts` (that module serves the
  interactive chart via `chart-levels.ts` / `level-pills.ts`). The pills already never
  overlapped anything (gutter geometry), so they are unchanged; W18 reuses `stackLabels`
  from that module for the name column.
- The golden fixture itself encoded the bug: its note plate's default spot covered the
  bottom of the EXIT label. The golden file is regenerated in this PR — exactly one line
  changes (the plate moves below the anchor with a leader line).

## Changes

- `lib/chart-svg/layout.ts` (new): shared layout geometry — `BoxRect`, `boxesOverlap`,
  `textBox`, `placeNameLabels` (mutual stacking via `stackLabels`, push past fixed boxes,
  drop when no clear spot), `LABEL_CHAR_PX`, `exitBaseline`, and `positionLabelRects`
  (the position layer's label boxes, mirroring the drawing geometry label by label).
- `lib/chart-svg/layers.ts`: `LayerCtx.obstacles` carries fixed boxes from higher-priority
  layers. `levelsLayer` places name labels as one resolved column against the position
  boxes, drops an unplaceable name (ray + pill still draw, drop reported), counts displaced
  names in the existing collisions telemetry, and returns `labelRects` (name + badge boxes).
  `annotationsLayer` requires candidates to clear obstacles and already-placed plates, widens
  the search a plate-height at a time, then retries without the zone washes (zones are
  background; the opaque plate covering one is the long-standing answer for an anchor deep
  inside a zone — text still never covers text), and drops a note whole with a telemetry
  entry when no spot clears. Within `positionsLayer`, the EXIT label now yields below the
  STOP / TARGET / stop-path label of its own position (`exitBaseline`) — an exit at the stop
  price previously printed EXIT over STOP by construction.
- `lib/chart-svg/render.ts`: computes `positionLabelRects` once and feeds them as obstacles
  to the levels pass, then levels' `labelRects` plus position boxes to the annotations pass;
  dropped notes merge into the render report.
- No chart-grammar constants touched (zone wash 0.10, level dash "7 4", 8 px right-edge
  labels, pill geometry); no new visible text. Off-scale note edge markers keep their fixed
  rows (documented boundary; in-scale plates do resolve against badges).

## Tests

- `lib/__tests__/chart-svg-w18.test.ts` (new, 12 tests): layout primitives; positionLabelRects
  geometry; two notes on one anchor stack; a clear note keeps its exact default spot; the
  golden-fixture note clears the EXIT label; drop-whole-and-report with a fabricated ctx;
  later notes drop first with drawn plates pairwise clear; level names a tick apart stack;
  a level name yields to a STOP label at the same price; an exit at the stop price no longer
  prints EXIT over STOP; displaced names count as collisions.
- Golden fixture regenerated (one line: the note plate's placement).

## Acceptance (local renders, Trade B 2026-11-23, 1m Databento bars)

- Trade B actual (position + PDH/ONH/ONL + 4 notes): 13 participants, 0 overlapping boxes.
- Crowded variant (7 levels incl. two a few points apart + 8 notes, three on one anchor):
  25 participants, 0 overlapping boxes; every note drawn, no collision drops.
- Geometric check parses the emitted SVG (plate rects verbatim; text boxes with the layout
  pass's own estimator) and asserts pairwise non-overlap across plates, pills, level names,
  badges and position labels; both PNGs also eyeballed.
- Renders: ~/workspace/mogmine-review/wave-18-acceptance/ (outside the repo).

## Verification

- Full gate by the wave lead on the final branch (see PR body for numbers).
- No migrations; no BOARD/NOTES/DECISIONS changes.
