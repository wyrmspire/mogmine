# Fix — off-domain clustered shelves badge instead of vanishing

Branch `fix/off-domain-shelf-badge` off main `5685ca6`. A renderer fix for a production
finding from the Wave 25 Flight 2 verification; no schema, pipeline or clustering changes.

## The finding (verified live 2026-12-05, build 5685ca6)

`POST /api/v1/charts/render` with `cluster_shelves: true` on the 2026-11-23 MES session
returned a manifest with `clustered {threshold_points: 5, max_objects: 14, cut: []}` — but
the SVG contained no shelf and no combined label. The live `/levels` payload for that
session chains ONL 6992, ADR inner low 6991.5, S1 6991.25 (within 0.75 pt), which must
cluster under the implemented rule. In the non-clustered control render of the same window
those three levels appear as off-scale badges at the bottom; in the clustered render they
were simply absent.

## Confirmed mechanism (traced in code)

The hypothesis was confirmed exactly:

1. Clustering DID form the shelf — `clusterShelves` returns it and `pipeline.ts` appends it
   to `doc.layers.shelves` (which is why the manifest reports it, `cut: []`).
2. `render.ts` stretches the price domain toward a shelf only when its FAR edge is within
   the W15-A cap (0.6 × base range). This shelf sat beyond the cap, so the domain did not
   move — the same reason the three levels badged individually in the control.
3. `shelvesLayer` (layers.ts) clamped the band to the plot: `y1 = max(top, y(high))`,
   `y2 = min(bottom, y(low))`, and for a shelf wholly below the domain `y2 <= y1`, so it
   returned nothing. Shelves had NO off-scale path at all — unlike `levelsLayer`, which
   badges off-scale levels and reports them in telemetry. The clustered levels therefore
   vanished silently: no band, no badge, no telemetry entry.

## The fix

- **`lib/chart-svg/layers.ts` — `shelvesLayer` now returns a `ShelvesLayerResult`**
  (`washSvg`, `badgeSvg`, `offScale`, `dropped`, `labelRects`) instead of a bare string.
  A shelf wholly outside the domain (nearer edge at or past the plot edge) badges exactly
  as a level does: `<g class="off-scale above|below">`, arrow triangle + combined label +
  price at the shelf's NEARER edge (high edge when below, low edge when above), in the
  shelf colour. Badges stack after the level badges on the same side under the shared
  3-per-side cap; overflow is dropped by name (`badge_cap`) in telemetry, and every
  off-domain shelf is reported in `report.offScale` whether badged or not. Time-boxed
  shelves whose extent misses the window still draw nothing and do not badge (Wave 25 F1
  semantics unchanged). In-domain and partially-overlapping shelves draw their clamped
  band exactly as before.
- **`lib/chart-svg/render.ts`** computes the shelves once, right after the levels pass
  (passing the per-side level-badge counts as the starting slots), paints the bands in the
  wash pass as before, pushes the badges into the marks pass after `levels.svg`, feeds
  `offScale`/`dropped` into the report, and adds shelf badge boxes to the annotation
  layer's obstacles alongside the level badge boxes.

## Tests

- **New `lib/__tests__/chart-svg-shelf-badge.test.ts` (8 tests):** the live Nov 23 chain
  clusters into `ONL / ADR inner low / S1` under the implemented rule; that shelf wholly
  below the domain badges at the bottom edge with the combined label at 6992.00 (nearer
  edge) and lands in `report.offScale`, domain unmoved; a shelf wholly above badges at
  its low edge; an in-domain clustered shelf still draws as a band and does not badge;
  controls — the same levels unclustered badge individually as before (3 badges, no
  combined label), and a shelf-less render is unchanged; a shelf badge stacks in the next
  slot after a level badge on the same side; the 3-per-side cap counts levels and shelves
  together, with the overflow shelf dropped by name, never silently.
- **`lib/__tests__/chart-svg-w15.test.ts`:** the far-shelf case previously pinned "the
  shelf stays out of the picture"; it now also pins the badge and the `offScale` entry
  (the no-stretch and no-band assertions are unchanged).

Targeted results: chart-svg family + agent-levels + settlement-cross-surface 143/143;
`tsc --noEmit` clean; `check:file-length` exit 0.

## File-length note

`lib/chart-svg/layers.ts` is 560 lines (450 target). It was already over target before
this lane (514 after Wave 25 F1) and is grandfathered/advisory per AGENTS.md §6.12; the
growth is the shelf badge path, which belongs with the level badge grammar it mirrors.
`render.ts` is 281 lines.
