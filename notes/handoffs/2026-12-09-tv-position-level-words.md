# Handoff — TV position parser: real level wording + reparse at reduce time (2026-12-09)

Branch `fix/tv-position-level-words` off origin/main `a2a18b9`. **Not merged, not pushed, not deployed.**

## The problem

The MB-16 text parser was built from TradingView's documented example message
("…price hits En at 54. Qty: 196. PnL: 3.38."). Real pings word the levels differently.
Verified live 2026-12-09, production held seven bodies: the two synthetic fixtures
(`En` / `TP`, with a timeframe token) and five real ones — no timeframe token
("MES1!, 1 long position, …"), "Entry" spelled out, an em-dash PnL before any exit,
and the exit worded **"Stop level"**. The stop ping —

`MES1!, 1 long position, price hits Stop level at 7243.5. Qty: 8. PnL: -300.00`

— was stored with parse_status "unparsed", because both text regexes captured the level
as a single `\S+` token ("Stop") and then expected "at" where the body says "level".
The reducer skips unparsed rows, so the 7251 lifecycle never closed.

## The change

`lib/tv-positions/parse.ts`:

- The level slot in both text regexes (`TV_TEXT_FULL`, `TV_TEXT_LOOSE`) now captures
  lazily up to " at ", so one- and two-word level phrases both match.
- `levelOf` additionally maps "target level" → target and "stop level" → stop. All old
  forms (`En`, `Entry`, `TP`, `SL`, `take profit`, `stop loss`, JSON fields) keep working.
- PnL already accepted negative decimals in the regexes; the fixtures now pin
  `-300.00` → -300 and the em-dash `—` → null (no numeric match, reads as null).

`lib/tv-positions/reduce.ts` — reparse at reduce time:

- New pure helper `effectiveEvent`: any event whose stored parse_status is "unparsed"
  is re-parsed from its stored `raw_body` (which the handler stores secret-stripped, so
  reparse sees exactly what the parser saw). If it now parses, the reducer folds a
  derived copy carrying the fresh fields; the stored row object is never mutated, and
  rows that still don't parse fold into nothing, exactly as before.
- This heals the live row with no data migration and no write path: the lifecycles
  endpoint (`lib/agent/dispatch.ts`) already routes every read through
  `reduceTvPositionEvents`, so the 7251 lifecycle now reads closed_stop, exit 7243.5,
  pnl -300. The records API still returns the stored row verbatim (parse_status
  "unparsed" in storage is the honest record of what the parser of the day made of it).
- The webhook route, its auth, and the stored rows' `raw_body` are untouched.

## Tests

`lib/__tests__/tv-positions.test.ts`, +2 tests (23/23 in the file):

- All seven production bodies as verbatim fixtures: entry/target/stop mapping,
  fractional qty (6.5), negative PnL (-300.00 → -300), em-dash PnL → null, plus a
  synthetic "Target level" body for the two-word target wording.
- Reducer-level: bodies 3→4→5→6 (parsed entries, alert restarts as the box was
  dragged) plus body 7 **in its stored production state** (unparsed, all fields null)
  fold into ONE lifecycle: closed_stop, entry 7251 (last refresh), exit 7243.5,
  pnl -300, qty 8, flags duplicate_entry_refreshed + entry_price_changed — and the
  stored row object is asserted unmutated afterwards.

Full gate in the worktree: suite 2574 pass / 0 fail / 1 skipped (baseline 2572/0/1,
+2 new), `tsc --noEmit` exit 0, `check:file-length` exit 0.

## Not in this PR

- The stored production row still says parse_status "unparsed" in the records API;
  only lifecycle reads re-derive. If a future consumer needs the healed parse outside
  the reducer, lift `effectiveEvent` into events.ts then.
- TV's reported qty remains as-reported evidence on lifecycles (Chris's ruling
  2026-12-09: MogMine sizes by its own math at promotion and ignores TV's qty) —
  that is promotion behaviour, not this parser fix.
