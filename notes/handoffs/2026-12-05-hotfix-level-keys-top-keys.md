# Hotfix — `level_keys` rejected by the chart document parser

Branch `hotfix/level-keys-top-keys` off main `c0913ab`. One parser fix, one parser
completion it exposed, three regression tests. No behavior change for any document
that parsed before.

## The bug

Production verification of Wave 25 Flight 2 found that POST /api/v1/charts/render
422s any document carrying top-level `level_keys`:

```
document: unknown field "level_keys"
```

`lib/chart-svg/document.ts` declares `level_keys` on `ChartDocument` and the pipeline
consumes it (`doc.level_keys`), but the `TOP_KEYS` allowlist in `parseChartDocument`
omitted it, so the unknown-field check killed the document before parsing. That made
F2's `cluster_shelves` unreachable for any caller using the top-level spelling, and
blocked F1 extents on canonical keys sent the same way. The lane tests never caught
it because they entered below the parser or spelled keys via `layers.levels`.

## What landed

**`lib/chart-svg/document.ts`**

1. `"level_keys"` added to `TOP_KEYS` — the named fix.
2. The parser now actually reads `raw.level_keys`. It never did: parsed `level_keys`
   were harvested only from `layers.levels` entries of the form `{ key }`. With only
   fix (1) the field would have been admitted and then silently dropped, leaving the
   feature just as unreachable. Top-level entries are parsed into the same internal
   list the value assembly dedupes by `key|from|to`, in the two spellings the resolver
   already accepts: a bare key string (`"pdh"`) or `{ key, from?, to? }` (extent
   validated by the shared `extentOf`, normalized to UTC ISO). Refusals name the
   field: non-array, more than `CHART_LIMITS.maxItems` entries, a key that fails
   `LEVEL_KEY`, or a bad extent (`level_keys[].from must be before level_keys[].to.`).

**Allowlist audit (same pass):** every other top-level field the parser reads is in
`TOP_KEYS`, and every `layers` field it reads is in `LAYER_KEYS` — `level_keys` was
the only parsed-but-unlisted field. The `cluster_shelves` sub-keys
(`threshold_points`, `max_objects`) are likewise listed and complete.

**`lib/__tests__/chart-svg-cluster.test.ts`** — three regression tests:

- Top-level `level_keys` parse in both entry forms (string; `{key, from, to}` with
  the extent normalized) and merge with keys harvested from `layers.levels`.
- Malformed top-level `level_keys` are refused by name (non-array, non-key entry,
  uppercase key, keyless object, inverted extent).
- End to end through `buildChart`: the Nov 23 document with keys sent top-level plus
  `cluster_shelves: true` renders the same shelves and lines as the `layers.levels`
  spelling, with the same `clustered` manifest record — the exact document shape
  production rejected.

## Verification (lane-targeted, per fleet discipline)

- chart-svg family (`chart-svg*.test.ts`): 119/119 pass, including the 3 new tests.
- Adjacent parser consumers (agent-levels, settlement-cross-surface, agent-openapi):
  29/29 pass.
- `npm run typecheck`: exit 0. `npm run check:file-length`: exit 0
  (document.ts 354 → 375 lines, under target).
- Full gate is the coordinator-in-chief's, after merge.
