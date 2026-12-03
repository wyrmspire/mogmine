# MM-W16 Lane C (`c-excursions`) — Opt-in trade excursions on single-trade reads

Closes the `docs/35 §8` open item ("MFE/MAE fields absent from trade reads") for `GET /api/v1/records/trades/{id}?include=excursions`.

## What changed

- **`lib/agent/trade-excursions.ts`** (new, 180 lines):
  - `parseIncludeExcursions(searchParams)`: accepts `include=excursions`, comma-separated values (`include=derived,excursions`), or repeated `include` params.
  - `computeTradeExcursions(trade, commands, limitKey, options)`: computes MAE/MFE on read via `excursions()` (`lib/trades.ts`) over bars loaded with `loadAgentCandles()` (`lib/agent/candles.ts`).
  - Returns `{ mae_price, mfe_price, mae_points, mfe_points, coverage, timeframe, source: "archive" }` (`mae_points <= 0`, `mfe_points >= 0`, matching `TradeDetail.tsx` and Strategy Lab `measure.ts`).
  - Open trades: evaluates closed bars up to `now` (excluding the entry bar and any still-forming bar) and sets `open: true`.
  - Practice trades linked via `practice_session_id`: reads `practice_sessions` via `commands.read`, fails closed (`practice_session_unavailable` / `invalid_replay_cursor` / `before_replay_cursor`) if unreadable, clamps both the candle fetch window and bar filter to `cursor_time`, and marks closed trades whose exit exceeds `cursor_time` as `coverage: "partial"`.
  - Never fails the trade read: provider/archive errors, rate limits, empty bars, short holds, or unsupported symbols resolve to `{ status: "unavailable", reason }`.
- **`lib/agent/dispatch.ts`** (449 lines, ≤ 450):
  - Added `includeExcursions?: boolean` to the `read` `AgentRoute` variant and `candleLoader?: CandleLoader` to `AgentDispatchOptions`.
  - Attaches `excursions` on single-trade reads (`type === "trades"`) when `includeExcursions` is true; supports combining with `includeDerived`; ignores non-trade collections.
- **`lib/agent/handle.ts`** (210 lines):
  - Added optional `candleLoader` and `nowMs` to `AgentRequestOptions` and forwarded them to `dispatchAgentRoute`.
- **`app/api/v1/records/[type]/[id]/route.ts`** (39 lines):
  - Parses `includeExcursions: parseIncludeExcursions(url.searchParams)` in `GET`.
- **`lib/__tests__/trade-excursions.test.ts`** (new):
  - 8 tests covering `parseIncludeExcursions`, closed LONG/SHORT trades (entry bar excluded), partial coverage, combined `include=derived,excursions`, open trade (`open: true`), unavailable bars (provider error, empty bars, rate limit, short hold), Practice replay cursor clamp (open trade, closed trade exiting after cursor, cursor at/before entry, missing pass fail-closed), and non-trade collection ignore.

## Verification (targeted gates)

- `nice -n 10 node --test --test-concurrency=2 lib/__tests__/trade-excursions.test.ts lib/__tests__/agent-api.test.ts`: **37 pass / 0 fail** (8 in `trade-excursions.test.ts`, 29 in `agent-api.test.ts`).
- `nice -n 10 npx tsc --noEmit -p .`: **0 errors**.
- `nice -n 10 npx eslint lib/agent/trade-excursions.ts lib/agent/dispatch.ts lib/agent/handle.ts 'app/api/v1/records/[type]/[id]/route.ts' lib/__tests__/trade-excursions.test.ts`: **0 errors** (6 pre-existing unused-import warnings in `lib/agent/dispatch.ts`).

## Lead wiring needed

1. **`lib/agent/openapi.ts`** (lead-owned, not edited by this lane):
   - Add a `recordIncludeParam` for `GET /records/{type}/{id}` (keeping list `GET /records/{type}` on `includeParam` = `"derived"` only) that documents `include` values `"derived"`, `"excursions"`, or comma-separated `"derived,excursions"`:
     - `excursions` applies to single trade reads (`trades`) and adds `{ mae_price, mfe_price, mae_points, mfe_points, coverage, timeframe, source: "archive", open?: true }` computed on read from archived bars via `loadAgentCandles` (clamped to a linked Practice pass's `cursor_time`; returns `{ status: "unavailable", reason }` when bars are unavailable and never fails the read).
   - Update `getRecord` (`"/records/{type}/{id}".get`) `parameters` from `[includeParam]` to `[recordIncludeParam]` and update its `200` description to note `{ record, meta, derived?, excursions? }` with `?include=derived` / `?include=excursions`.

## Migrations

None.

## Known gaps

- Trades held longer than 7 days (`RANGE_CAP_MS["5m"]`) return `{ status: "unavailable", reason: "window_too_long" }` rather than issuing multi-chunk upstream fetches on a single GET.
- `source` is fixed to `"archive"` per task spec even when `loadAgentCandles` falls back to Yahoo for recent unarchived bars.
