# Wave 25, Lane F2 — Clustered shelves from engine levels

Branch `wave-25/f2-clustered-shelves` off main `133c3b2`. One new pure helper, one opt-in
document field, one pipeline branch. No default behavior changes anywhere.

## What landed

**`lib/chart-svg/cluster.ts` — `clusterShelves(levels, options)` (new, pure).**
Input: the engine's computed levels as `{key, label, price, role}` plus a price center.
Output: document-ready `shelves` (`ChartShelfInput[]`), document-ready `lines`
(`ChartLevelInput[]`), and `cut` — every level the budget removed, named by key/label/price.

The clustering rule, precisely: levels sort by price, highest first. Walking down, a level
joins the cluster above it when the gap to the previous level's price is at most
`thresholdPoints` (default 5, per Grok Bot's TV markup rules) — single-linkage chaining, so a
shelf can span more than the threshold end to end when each step is within it. A cluster
covering two or more distinct prices becomes one shelf spanning low→high; its label is the
members' labels joined `" / "` (highest first, e.g. `PDH / ONH`) and its constituents are
those same labels in that order. A cluster at a single price (exact duplicates) stays one
line with the joined label — the same merge `levelLines` already makes — and a lone level
stays a line untouched.

The budget (default 14 objects, shelves + lines together) then cuts the drawings farthest
from the center: a line's distance is its price's, a shelf's is the distance to its nearer
edge (zero when the center sits inside it). Ties cut the higher drawing first, so results are
deterministic. Cuts are reported per member level with `as: "shelf" | "line"` — never silent.

**Price center choice:** the pipeline passes the reference it already resolves canonical
levels against — the stored trade's entry price at `levels_at: "entry"`, else the window's
first (entry, no trade) or last (chart_end) close. It is the same price that decides each
level's role, so the budget keeps what is near the decision the chart explains.

**Wiring (opt-in only).** `ChartDocument` gains a top-level `cluster_shelves` field:
`true` for the defaults, or `{threshold_points, max_objects}` (validated by name in
`parseChartDocument`: threshold in (0, 500], max_objects a whole number 1–50). In the
pipeline, when the flag is present AND canonical keys were requested, the resolved levels
run through the helper: kept lines are marked canonical exactly as before (verified truth,
hindsight suffix at chart end — shelf labels get the same hindsight suffix, constituents
keep their clean names), clustered shelves are appended after any agent-authored shelves,
and the render manifest's `levels` record gains `clustered: {threshold_points, max_objects,
cut}` so a saved chart says what was drawn as zones and what the budget dropped.
Agent-supplied explicit price levels and shelves are never clustered. Without the flag the
pipeline takes the identical code path as before (pinned by a control test).

**`lib/chart-svg/resolve.ts`:** `keyedLevelsFromPayload` added (same resolution and error
text as `levelsFromPayload`, but keeps each level's key for the helper and the cut report);
`levelsFromPayload` is now a thin projection over it — one resolution path, no drift.

## Decisions stated

- Combined labels join the engine's own labels verbatim (`ADR High / ADR inner high`), the
  vocabulary the engine and the interactive chart already print — no new abbreviations.
- Exact-price duplicates merge into a line, not a zero-height shelf (the document validator
  requires `low < high` for shelves, and a line is what the owner's markup draws there).
- The flag without `level_keys` is a no-op: there are no engine levels to cluster, and
  agent-authored drawings are the agent's own composition.

## Tests

`lib/__tests__/chart-svg-cluster.test.ts` — 14 tests, all passing:
- The Nov 23-shaped fixture (verified session values: PDC 7197.25, PP 7104, R1 7309.75,
  R2 7422.50, S1 6991.25, PDH 7216.50, PDL 6898, ADR High 7117.75, ADR Low 6927.75; ONH/ONL
  and ADR inner bands placed representatively): shelves `PDH / ONH`,
  `ADR High / ADR inner high`, `ONL / PDL`; the other six levels stay lines; nothing cut.
- Transitive chaining (100/96/92 at threshold 5 → one shelf spanning 92–100), threshold
  configurability (1 pt separates everything; 20 pts pulls PDC and PP into shelves), the
  no-cluster case, the identical-price merge, budget cutting farthest-first with per-level
  reporting (maxObjects 5 on the Nov 23 set cuts the ONL/PDL shelf, ADR Low, S1, PP), a
  center-inside-shelf shelf outliving a farther line, and empty input.
- Document parse: opt-in forms accepted, defaults off, malformed values refused by name.
- Pipeline (fake-supabase harness, stubbed levels payload): clustered render's manifest
  carries the shelves + lines and `levels.clustered` with an empty cut; a max_objects 5
  render reports the five cut levels by key; the same document without the flag draws all
  twelve levels as lines with no `clustered` record — default behavior unchanged.

Targeted suites: chart-svg-cluster 14/14; chart-svg, chart-svg-grammar, chart-svg-visual,
chart-svg-w13/w14/w14-c2/w15/w18, settlement-cross-surface, levels, chart-levels 121/121;
agent-openapi, chart-svg-w14-c2-png, session-levels, level-withheld 33/33.
`tsc --noEmit` clean; ESLint clean on all touched files; `git diff --check` clean.

File lengths (target 450, `check:file-length` exit 0): cluster.ts 135 (new), pipeline.ts
150 → 181, document.ts 296 → 323, resolve.ts 125 → 134, manifest.ts 74 → 78. None over
target; no grandfathered file touched. No BOARD/NOTES/DECISIONS edits.

## Acceptance note

The brief's production proof (a Nov 23 render with the clustered shelf set) runs after merge
from the production endpoint, per the wave pattern; the pipeline tests above pin the same
shelf set against the hand-read of the Nov 23 levels.
