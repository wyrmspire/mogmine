# Daily-Flow Strategy Lab Skills

Read-only Strategy Lab skills exposing MogMine's simulated daily-flow helpers (`lib/daily-flow/premarket-context.ts` and `lib/daily-flow/eod-review-summary.ts`).

## Skills

### `premarketContext@1`
- **Kind**: `label` (`knownAt: "bar-close"`)
- **Source**: `buildPremarketContextBundle` in `lib/daily-flow/premarket-context.ts`
- **Purpose**: Builds a bounded premarket context bundle combining canonical Bridge levelset-5 levels, ADR proximity zones, and `researchFindings@1`.
- **Mode**: Always returns `mode: "simulated"`.
- **Parameters**:
  - `findingsStatus` (`"all" | "CLOSED" | "completed" | "OPEN" | "ACTIVE" | "REJECTED"`, default `"all"`)
  - `findingsLimit` (integer `1..20`, default `5`)

### `eodReview@1`
- **Kind**: `label` (`knownAt: "bar-close"`)
- **Source**: `buildEodReviewSummary` in `lib/daily-flow/eod-review-summary.ts`
- **Purpose**: Produces an end-of-day simulated review summary reusing the premarket context bundle.
- **Mode**: Explicitly marked `mode: "simulated"` (isolated from executed trades).
- **Parameters**:
  - `findingsStatus` (`"all" | "CLOSED" | "completed" | "OPEN" | "ACTIVE" | "REJECTED"`, default `"all"`)
  - `findingsLimit` (integer `1..20`, default `5`)
