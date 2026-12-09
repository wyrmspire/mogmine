# Handoff — TV position webhook owner resolution fix (2026-12-09)

Branch `fix/tv-position-owner` off main `9a2c8ad`. **Not merged, not pushed, not deployed.**

## The problem

In production, `POST /api/v1/market/tradingview-positions` with a valid secret answers
`{"error":"Position event owner could not be resolved"}` (503). The inbox built on
`wave/tv-position-inbox` resolved the event owner as "the one distinct user holding a
live agent token" and fails closed on ambiguity — but production intentionally has
several token-holding users (the split journals: Gmail sandbox user + Proton
real-journal user), so the owner never resolves and no ping can be staged.

## The change

One file of logic: `lib/tv-positions/store.ts`.

- New exported pure function `resolveTvPositionOwner(configuredUserId, liveTokenUserIds)`
  holds the whole decision, so it is unit-testable without Supabase:
  - `TV_POSITION_OWNER_USER_ID` set (trimmed, non-empty): the owner is that user **iff**
    they hold a live agent token (a non-revoked row in `mogmine_agent_tokens` — the same
    check the original code used to define a user of this deployment). An id holding no
    live token returns `null`, and the handler keeps failing closed with the same 503.
  - Variable unset/blank: behaviour is exactly as before — the one distinct live-token
    holder wins; zero or several holders return `null` (503).
- `createTvPositionStore().resolveOwnerUserId()` now reads
  `process.env.TV_POSITION_OWNER_USER_ID` first. When it is set, the token query also
  filters `user_id = <configured>`, so a crowded token table cannot push the configured
  owner past the 100-row read limit. When unset, the query is unchanged.
- Nothing else moved: auth, freshness, dedupe, staging and the records-API write wall
  are untouched, and no event is ever staged for a guessed owner.

## To go live after merge

Set one new env var in Vercel (production) and redeploy:

- **`TV_POSITION_OWNER_USER_ID`** = the Proton journal user's id
  (`7900dd36-3527-4405-b92e-a52ab103b950`) — staged position events belong to Chris's
  real journal, not the Gmail sandbox.

Until it is set, the endpoint keeps answering 503 exactly as today (no behaviour change
on deploy alone).

## Tests

- `lib/__tests__/tv-positions.test.ts`: 16 → 21 tests, all pass. New: configured owner
  wins over several token holders (incl. whitespace trimming); configured id with no live
  token fails closed; unset + single distinct holder resolves (duplicates collapse);
  unset + zero/several holders fail closed; handler answers 503
  "Position event owner could not be resolved" and stages nothing when the writer
  resolves no owner.
- Full suite: 2573 tests, 2572 pass, 0 fail, 1 skipped.
- `tsc --noEmit` exit 0. `npm run check:file-length` exit 0
  (store.ts 62 lines, test file 326 lines).
