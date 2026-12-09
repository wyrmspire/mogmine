# Handoff — TradingView position-alert inbox (2026-12-08)

Branch `wave/tv-position-inbox` off main `fd58384`. **Not merged, not deployed.**

## What landed

Chris's native Long/Short Position drawings can now report themselves to MogMine.
TradingView's position alerts (Aug 2026) fire one webhook ping when price hits the
entry, and one more when it hits the target or the stop. Those pings land in a new
collection, `tv_position_events`, as **staged observations — never journal trades**
(MogBridge D-002: hooks carry, never create; D-008: alerts are live-only, Bar Replay
never fires them). An agent reads the events, folds them into lifecycles, and promotes
the real ones into trades by hand, exactly like the manual Dec 7 logging — except the
data arrives structured instead of being read off drawings.

## Pieces

- `POST /api/v1/market/tradingview-positions` (`app/api/v1/market/tradingview-positions/route.ts`,
  handler `lib/tv-positions/handler.ts`, store `lib/tv-positions/store.ts`). Every accepted
  ping returns 200 with the event id; an identical redelivery within 10 minutes returns
  the original id with `duplicate: true` and writes nothing.
- Collection `tv_position_events` (registry + contract + both adapters wired like every
  other collection; table migration `supabase/migrations/20261208200000_mogmine_tv_position_events.sql`,
  generic journal shape `(user_id, id, record jsonb)` with generated `parse_status`,
  `level_hit`, `received_at`, `body_hash` columns). Each record stores the raw body
  verbatim, `received_at`, parse status, and parsed fields (ticker, canonical symbol,
  direction, level_hit entry|target|stop|unknown, price, qty, pnl, event_time).
- **Write restriction:** the records API reads the collection normally
  (`GET /api/v1/records/tv_position_events`), but the command layer refuses
  create/update/delete for this type with `forbidden` (403) — writes come only from the
  webhook route under the service role. Honest seam note: the restriction lives in
  `lib/commands/journal-commands.ts`, the one layer every records-API write passes
  through; the storage adapters themselves stay generic, like all other types.
- Parser (`lib/tv-positions/parse.ts`): JSON bodies with explicit fields, and
  TradingView's default message text ("MES1!, 1m long position, price hits En at 7215.
  Qty: 6. PnL: 0." — En/TP/SL map to entry/target/stop). Unparseable bodies are stored
  raw with `parse_status: "unparsed"` — never dropped.
- Reducer (`lib/tv-positions/reduce.ts`, pure): folds events into lifecycles keyed by
  (symbol, direction) — entry opens; target/stop closes with the outcome; an exit with
  no entry is an `orphan_exit`; a second entry while open (alert restart after a box
  edit) refreshes instead of duplicating; an entry after a close opens a new lifecycle;
  entry + exit inside the same minute flags `ambiguous`. Exposed read-only at
  `GET /api/v1/market/tv-position-lifecycles` (agent key), chosen over a derived-field
  hack because dispatch already centralises agent reads.
- OpenAPI: both operations documented (`ingestTradingViewPosition`,
  `getTvPositionLifecycles`) with component schemas (`TradingViewPositionAck`,
  `TradingViewPositionInput`); the collection joins `COLLECTION_KEYS` automatically.

## The secret (the one mechanism choice that matters)

**No new env var.** The route reuses the Bar Streamer's `TRADINGVIEW_WEBHOOK_SECRET`
(already set in Vercel) and its constant-time comparison (`isAuthorizedTradingView`).
TradingView sends no custom headers, so the credential may ride any of:

1. `?secret=<value>` on the webhook URL — **the recommended setup**: the alert message
   stays TradingView's default text, untouched.
2. a `secret` field in a JSON message body,
3. an `Authorization: Bearer` header (for non-TV callers / tests),
4. a `secret: <value>` line appended to a custom message — that line is stripped before
   storage, so the secret never lands in the database (the one exception to verbatim
   raw-body storage, deliberate).

Unset/blank env var → 503 (fail closed, distinct from a wrong secret's 401). A carried
event time more than ±5 minutes off server time → 422 (MogBridge webhook hardening).
Rotating the secret means updating both TradingView alert URLs (streamer + positions).

Owner stamping: the webhook has no session, so the store resolves the owner as the one
distinct `user_id` holding a live (non-revoked) agent token in `mogmine_agent_tokens`;
zero or several owners → 503, fail closed.

## Chris's go-live steps (in order)

1. **Apply the migration** `supabase/migrations/20261208200000_mogmine_tv_position_events.sql`
   to showmob-dev (single-file `db query` + `migration repair`, never a blanket push —
   the usual procedure). Until this lands, the webhook answers 500 and reads answer
   unavailable; nothing is lost, TV retries are not relied on.
2. Merge this branch and let Vercel deploy. No Vercel env changes needed
   (`TRADINGVIEW_WEBHOOK_SECRET` is already set for the Bar Streamer).
3. In TradingView, per trade: draw the Long/Short Position box → right-click it →
   **Add alert** → **Notifications** tab → tick **Webhook URL** → paste
   `https://mogmine.vercel.app/api/v1/market/tradingview-positions?secret=<the TRADINGVIEW_WEBHOOK_SECRET value>`
   → keep the pre-filled default message → **Create**. One alert per drawing.
   (Optional: replace the message with JSON —
   `{"secret":"<value>","ticker":"{{ticker}}","direction":"long","level":"entry","price":0,"qty":0,"pnl":0}` —
   but the default text already carries ticker, level, price, qty and PnL, and the
   parser reads it; the JSON route exists for future precision, not necessity.)
4. Test with one live box on the 1-minute chart, as planned; then
   `GET /api/v1/records/tv_position_events` shows the staged pings and
   `GET /api/v1/market/tv-position-lifecycles` shows them folded.

## Verification (real output)

- New tests `lib/__tests__/tv-positions.test.ts`: **16/16 pass** — parser fixtures
  (documented default text for entry/target/stop incl. the literal SWRD example, a JSON
  body, garbage stored unparsed); handler auth (unset env 503, missing/wrong secret 401,
  query-param / JSON-field / token-line acceptance, stale event time 422, fresh 200,
  idempotent redelivery); reducer (clean win, clean loss, orphan exit, restart-duplicate
  refresh, two sequential trades at the same levels, same-minute ambiguity); and the
  records-API boundary (list reads a staged row; create/update/remove all `forbidden`).
- Full suite: **2567 pass / 0 fail / 1 skipped** (2568 tests; baseline at fd58384 was
  2551 pass). Typecheck exit 0. `check:file-length` exit 0.
- File-length (§6.12, before → after, with justification): `lib/agent/dispatch.ts`
  449 → 458 and `lib/persistence/local-adapter.ts` 449 → 453. Both growths are the
  collection wiring itself (one route case + import; one slot + repository entry) —
  splitting either file is a dedicated refactor and does not belong in this lane.
- The #185a guard lists in `lib/__tests__/auth.test.ts` were extended to name
  `lib/tv-positions/store.ts` as a sanctioned service-role reader (server-only,
  staged events only). `lib/agent/handle.ts` is untouched; its graph still reaches
  no store modules.

## Known limits (stated, not hidden)

- Dedupe is read-then-insert inside the 10-minute window; two identical pings arriving
  in the same instant could both stage. Single-user alert traffic makes this a
  theoretical race; the reducer tolerates a duplicate entry ping as a refresh anyway.
- The reducer matches an exit to the open lifecycle for its (symbol, direction) —
  two simultaneous boxes on the same symbol and direction would fold together.
  Chris runs one box per side; a second box per side is a future refinement.
- The qty in TradingView's default message is the drawing's own risk-computed qty
  (its account/risk settings), which may differ from the contracts actually traded —
  whoever promotes a lifecycle into a trade confirms size then, as with the Dec 7 trades.
