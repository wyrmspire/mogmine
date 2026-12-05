# Badge distance ordering handoff

- Off-scale badges now stack by distance, not class. Before: levels badged first and shelves
  took the remaining slots under the shared 3-per-side cap (PR #362), so on the production
  2026-11-23 MES chart the clustered shelf "ONL / ADR inner low / S1" (6991.25–6992, the
  nearest drawing below the domain) was dropped by the cap while farther levels (ADR Low
  6927.75, PDL 6898) badged — the clustered levels vanished from the picture anyway.
- `lib/chart-svg/layers.ts`: `levelsLayer` and `shelvesLayer` no longer paint badges. Both
  return `BadgeCandidate[]` — label, direction, distance in px beyond the domain edge (a shelf
  measures from its nearer edge), and a `draw(slot)` closure over the shared `badgeDraw`
  helper (the two duplicated triangle/text blocks are now one). In-domain shelves still draw
  as bands; time-boxed drawings whose extent misses the window still produce nothing.
- `lib/chart-svg/render.ts`: merges level + shelf candidates per side into ONE stack ordered
  by distance (nearest first, slot 0 nearest the edge), sharing the existing 3-per-side cap;
  overflow still drops BY NAME in telemetry (`badge_cap`). Placed badge boxes feed the
  annotation obstacle set exactly as before.
- Tests (`lib/__tests__/chart-svg-shelf-badge.test.ts`): added the Nov 23-shaped regression —
  shelf + RTH close 6943.75 / ADR Low 6927.75 / PDL 6898 below the domain: the shelf badge
  appears and PDL, the farthest, is the named cap drop. Two existing pins updated deliberately
  because they encoded the old class-first order: the stacking test (shelf now takes the
  edge-nearest slot ahead of PDL) and the shared-cap test (L3 now drops instead of the shelf).
  No other pins changed.
- Targeted results: chart-svg family 128/128 pass, indicator-engine-package 6/6 pass,
  `npm run typecheck` clean, `check:file-length` exit 0. layers.ts 560 → 576 lines (already
  over the 450 target, grandfathered/advisory; the shared badge helper kept growth to +16).
- PR opened without merging; the full gate is the coordinator-in-chief's.
