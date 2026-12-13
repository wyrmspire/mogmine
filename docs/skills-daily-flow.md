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

### `eodReview@1` (1.1.0, active)
- **Kind**: `label` (`knownAt: "bar-close"`)
- **Source**: `lib/daily-flow/session-trades.ts` (pure adapter and summary) fed by `lib/agent/session-trades.ts` (read-only `JournalCommands` loader), run through `POST /api/v1/strategy-lab/skills/run`.
- **Purpose**: Summarises the owner's real journal trades for the session as known at `at`. All symbols are included. Trading and practice are never mixed: without `practice_session_id` only the trading workspace is read; with a pass, only that pass's trades (its market date must equal the session date). Sample trades are excluded.
- **No hindsight**: trades entered after `at` are left out; a trade not exited by `at` is open with no outcome or R.
- **R**: gross result in R (before fees) from `resolveRSize` (a trade's frozen size wins) and `resultR`. If any closed trade has no computable R, `totalResultR` is null and `unknownResultCount` says how many. Open trades are not in the total.
- **Absent is not empty**: no supplied context (including `trade_id` mode, which needs a point-in-time `at`) is unavailable. A successful read with no trades is `sessionState: "verified-empty"`. A failed read fails the request.
- **Outputs**: sessionState, sessionClosed, workspace, tradesCount, closedCount, openCount, wins, losses, scratches, unknownResultCount, totalResultR, plannedLevelsCount, adrZonesCount, tradesJson, summaryText. No journal free text. Bridge level counts are null, with a note, when no levels exist for the date.
- **Parameters**: `findingsStatus` and `findingsLimit` are accepted as before and only shape the Bridge bundle used for level counts.
- The simulated builder `buildEodReviewSummary` is separate and never receives real records.
