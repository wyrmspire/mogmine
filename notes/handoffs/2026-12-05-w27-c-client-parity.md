# Wave 27, Lane C — Client settlement parity + attention-count copy

## Part 1 verdict: REAL, both halves — fixed

The review's suspicion was correct. Traced end to end:

- **Server** (what /levels, the agent and the SVG renderer use): `productionSettlementSource`
  resolves trader stated > CME > Yahoo (a stored `yahoo_1d` row, else the live Yahoo fallback),
  and every Yahoo quote is stamped `source: "Yahoo 1d close"`, `isProxy: true`
  (`lib/agent/settlement.ts` relabels the raw picker output — the Wave 24-B demotion).
- **Client** (the in-app trade chart): `useTradeLevels` → `loadSettlementQuote`
  (`lib/settlement.ts`) fetched Yahoo 1d bars from `/api/market-data` and ran the raw LV-02
  picker (`settlementQuoteFromDailyBars`, `lib/levels.ts`) itself. It never consulted the
  settlement store, and it kept the picker's raw provenance: `isProxy: false`.

So two divergences, both live:

1. **Value.** Record a trader-stated settlement for a session (the workflow Wave 24-B built)
   and every server surface settles PDC and the floor pivots on the stated price while the
   in-app chart silently keeps the Yahoo close — the Dec 3 shakedown split (7413.25 stated
   vs 7415.25 Yahoo), mirrored. The Wave 25-C cross-surface pin covers renderer vs /levels
   only; the client loader was never in it.
2. **Label.** The client's quote claimed the Yahoo close is *not* a proxy. That is visible,
   not just stored: `lib/levels.ts` labels the level "PDC (proxy)" only when the quote is a
   proxy, and `lib/chart-levels.ts` dashes a proxy member's ray (LV-1) — so the app chart
   drew PDC solid/authoritative where the server surfaces draw it as a proxy. The old client
   test pinned `isProxy: false` for a Yahoo close; that pin was the bug, and it is reversed.

### The fix

- **New route `GET /api/settlement?symbol=&session_date=`** (`app/api/settlement/route.ts`):
  the app-facing read of the chain, composed at the route layer from
  `productionSettlementSource()` — the sanctioned composition point, so
  `lib/agent/handle.ts`'s graph still reaches no store module (#185a invariant intact).
  400 on a bad symbol/date, 404 when the chain has nothing.
- **`lib/settlement.ts` defers to the chain.** Order: an authoritative cached quote (stated
  or CME — it never changes) serves without asking again; otherwise the chain is asked and
  its quote is cached and returned; with the chain unreachable, a cached proxy still serves;
  only then does the device pick the daily bar itself, and that pick is now stamped
  `isProxy: true`. Quotes cached by the old loader (Yahoo source, `isProxy: false`) are
  recognised as proxies by their source label, so an old cache cannot keep claiming
  authority — the chain is consulted and replaces it.
- `SettlementDependencies` gains `requestQuote` (the chain read) alongside the existing
  bars `request`, so the whole contract stays testable on the device side.

Offline behaviour is preserved: chain unreachable + proxy cached → the chart still draws,
labelled as a proxy; nothing cached → levels withheld by name, as before.

## Part 2: attention-count copy

One line added to the Loose ends panel in `components/StateScreen.tsx`, directly under the
three count rows:

> These read each record's own flags — not marked reviewed, no tags. The nav bubbles count
> what is waiting instead: past sessions no daily review covers, trades with no playbook.
> Different measures, so the numbers differ.

Both halves are from the code, not invented: loose ends
(`lib/state-snapshot.ts`) count `review_status !== "reviewed"` and trades with no
`quick_tags`; the attention counts (`lib/attention-counts.ts`) count past-session trades
whose session scope no daily review covers, and trades with no `playbook_id`. Same words
("unreviewed", "untagged"), different measures — which is why the numbers could differ
with no explanation anywhere on the screen.

## Verification

- `node --test` targeted: settlement, settlement-resolution, settlement-cross-surface,
  settlement-store, settlement-record, attention-counts, state-snapshot, state-route —
  52/52 pass.
- Adjacent consumers: levels, chart-levels, agent-levels, agent-levels-settlement,
  level-withheld, session-levels, week-levels-loading — 71/71 pass.
- `npm run typecheck` — exit 0.
- `npm run check:file-length` — exit 0 (touched files: lib/settlement.ts 94 lines,
  app/api/settlement/route.ts 19, components/StateScreen.tsx 94).
- Full gate is the coordinator-in-chief's, per lane discipline.

## Judgment calls

- The chain is asked on every load unless an authoritative quote is cached. A proxy is
  deliberately never the last word while the chain is reachable, because a stated
  settlement can be recorded after the proxy was cached; the store read behind the route
  is one indexed lookup, and the route's own Yahoo fallback is the same series the device
  used to fetch directly.
- `requestQuote` returns null on the route's 404 (chain answered, has nothing) and rejects
  on network failure, so the loader can tell "no chain answer" from "no chain" — both fall
  back, but only the latter keeps a cached proxy ahead of a fresh local pick.
