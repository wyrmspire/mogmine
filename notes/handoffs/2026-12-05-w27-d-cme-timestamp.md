# Wave 27 Lane D — CME settlement timestamp desk-check (verify-first)

Owner's review question: the CME parser stamps settlements with a fixed 06:00 UTC timestamp
on the trade date — verify publication date, DST, and replay availability; a settlement must
never be treatable as known before CME actually publishes it. Plus: confirm the Yahoo 1d
close is labelled `isProxy: true` on every surface that presents it.

## Check 1 — what the 06:00 UTC stamp means: WRONG semantics, FIXED

- The stamp is `published_at` on `mogmine_market_settlements` rows, written by
  `ingestCmeSettlementFile` (lib/market-data/cme-settlements.ts). The field is an
  availability/provenance field, not a session marker: the sibling producer
  (trader-stated rows, lib/agent/settlement-record.ts) stamps the true instant the value
  became known (`now` at statement time).
- `${tradeDate}T06:00:00.000Z` is 00:00 CST / 01:00 CDT **on the trade date** — midnight
  Chicago at the START of the trade date, roughly 15 hours before that date's settlement
  exists (it is determined at the 17:00 ET close) and about a day before CME/DataMine
  publication (afternoon Chicago time; the EOD file later still). The old comment's claim
  ("DataMine publishes around midnight CT") described the END of the trade date; the code
  stamped its start.
- Fix: `cmeSettlementPublishedAt(tradeDate)` stamps midnight America/Chicago at the END of
  the trade date (00:00 CT on the following day), computed with Intl so it tracks DST:
  2026-12-04 → `2026-12-05T06:00:00.000Z` (CST); 2026-06-05 → `2026-06-06T05:00:00.000Z`
  (CDT). The table is empty and there is no CME transport, so the fix is safe by
  construction. Pinned by new tests in cme-settlements.test.ts, including a
  stamp-after-session-close assertion across DST-boundary dates.

## Check 2 — could anything expose a settlement early once data flows: NO live path

- `publishedAt` has **zero consumers**. A full-repo grep shows it is written by the two
  producers and round-tripped by settlement-store.ts, and read by nothing. It cannot gate
  anything today; the risk was purely that the field's obvious future use (availability
  gating) would have inherited the wrong-by-a-day stamp. Fixed under Check 1.
- The operative availability gate is `SettlementQuote.availableAt`, compared against the
  decision/as-of instant in lib/levels.ts (`settlement.availableAt <= asOf`) and
  lib/session-indicators.ts (PDC). Every producer sets it to the **prior session's close**
  (17:00 ET) — the shared LV-02 picker (lib/levels.ts) and the store-backed source
  (lib/agent/production-settlement-source.ts) alike, uniformly for stated, CME, and Yahoo
  rows; the stored rows' `published_at` is never consulted when building a quote.
- A settlement is only ever consumed as a LATER session's prior (PDC / floor pivots for
  session T+1, live or in Practice replay, whose cursors sit inside T+1). Real-world CME
  publication (afternoon CT on T) precedes every such decision time, so no replay or live
  path can surface the value early.
- Observation, not fixed (shared convention, beyond this lane): `availableAt` = session
  close is a few hours ahead of CME's completed afternoon posting. It is harmless for all
  current consumption (next-session decision times), but a future surface that evaluated
  as-of instants inside the evening of the settlement's OWN session would read the quote as
  known at the close. If such a surface is ever built, revisit the convention then.

## Check 3 — Yahoo proxy labelling per surface: client was DROPPING it, FIXED

- Levels payload (agent): OK. The production chain relabels — stored `yahoo_1d` rows and
  the live fallback both enter with `isProxy: true` (production-settlement-source.ts,
  agent/settlement.ts `yahooSettlementSource`), and `settlementProvenance` surfaces
  `is_proxy` from the winner. Pinned by settlement-resolution.test.ts.
- Renderer: OK. Charts compose the same production chain at the route (Wave 25-C);
  settlement-cross-surface.test.ts pins renderer == /levels.
- Client (trade chart): WAS WRONG. `loadSettlementQuote` (lib/settlement.ts) returns the
  shared picker's raw quote, and the picker returns `isProxy: false` by design (each
  source owns the relabel). The client loader never relabelled, so the device trade chart
  presented a Yahoo 1d close as plain "Settlement" / "PDC" — while the chart machinery
  (lib/chart-levels.ts, computeLevelsFromInputs) fully supports the "Settlement proxy" /
  "PDC (proxy)" presentation it never received. A pinned test even asserted
  `isProxy === false` for the loader.
- Fix: the loader now relabels every quote it returns to `isProxy: true` — fresh and
  cached (normalizing on read also repairs IndexedDB quotes cached before the relabel).
  Its only data source is Yahoo daily bars, so the relabel is total. Tests updated:
  settlement.test.ts now pins `isProxy === true` on the fresh path and normalization of a
  stale cached quote on the read path.

## Targeted results

- Settlement family (cme-settlements, settlement, settlement-store, settlement-resolution,
  settlement-cross-surface): 26/26 pass.
- Adjacent (levels, chart-levels, agent-levels, agent-levels-settlement, session-levels):
  58/58 pass.
- `npm run typecheck` exit 0; `npm run check:file-length` exit 0.
