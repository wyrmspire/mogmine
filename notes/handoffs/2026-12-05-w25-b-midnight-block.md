# Wave 25 Lane B — the midnight block: root cause, fix, backfill ledger

## Root cause (evidence, not inference): Yahoo's 1m product does not publish the ET day seam

Every post-Databento session is missing the same 10 bars, 04:59–05:08Z
(23:59–00:08 ET). Direct probes of Yahoo's chart API on 2026-12-05 prove the
minutes are absent **in Yahoo's own payload**, before any MogMine code runs:

- Wide window (the cron's actual shape, 2026-11-29T23:00Z → 2026-12-04T23:00Z),
  MES=F: 7,185 bars; the Dec 3 seam reads 04:58 (real), then 05:00–05:08 with
  **null OHLCV**, then 05:09 (real). The 04:59 bar is not in the payload at all.
- Narrow 1-hour windows, a 1-day window, and the `range=5d` request style:
  identical — 05:00–05:08 null, 04:59 absent. Not a window-shape artifact.
- Same result for MESZ26.CME, ES=F and ESZ26.CME: it is Yahoo's CME
  equity-futures 1m feed generally, not a ticker.
- The trades exist: Yahoo's own 5m bar at 05:05Z on Dec 3 carries volume 1,885.
  Yahoo's 1m stitching loses the seam minutes; its other granularities do not.
- The cron has re-recorded the identical hole on every run since 2026-11-25:
  `mogmine_market_coverage` shows `[04:59Z/05:09Z)` missing for 2026-11-25 and
  2026-12-01…04, source yahoo_finance, updated by successive 23:00Z runs.

**Our pipeline loses nothing Yahoo sends.** The provider drops null-quote rows
by design (never invent data); fetchChunked, bySession and the contract
corroboration were each audited against the raw payloads and pass every bar
Yahoo actually publishes. The Databento era is complete because Databento
records every trade. Suspects from the brief — cron window math, the W20
write-through boundary, the store's expected-bar computation — are each
cleared by the payload evidence above.

## The fix (code): reconciliation now names the seam

No code can make Yahoo publish minutes it does not have. What was ours to fix:
the top-up recorded this known, permanent source behaviour as an anonymous
"partial" on every run, indistinguishable from a real outage. Now:

- `isYahooSeamMinute(ms)` (lib/market-data/top-up.ts) — the ET day-seam minutes
  (23:59 and 00:00–00:08 ET), computed on America/New_York wall time so it
  follows DST (04:59Z in EST, 03:59Z in EDT).
- `reconcileSessionCoverage` additionally returns `sourceGapRanges` (missing
  ranges inside the seam) and `unexpectedMissingRanges` (everything else);
  `TopUpSessionSummary` carries both as `source_gap_ranges` /
  `unexpected_missing_ranges` into the job result JSON. **Status semantics are
  unchanged** — a seam-only session is still `partial`; the completeness
  doctrine is not relaxed by one minute.
- Tests (4 new, market-data-top-up.test.ts): the classifier in EST and EDT;
  reconcile naming a seam-only hole (Dec 3 shape) as a pure source gap; a
  mixed session (seam + the real Dec 2 09:04Z Yahoo hole) separating the two;
  an end-to-end runArchiveTopUp session missing only the seam.

## Backfill: attempted through the platform's own machinery — Yahoo has nothing to give

Repair run via POST /api/v1/market/top-up (runArchiveTopUp, kind "repair"),
window 2026-11-24T23:00Z → 2026-12-04T22:00Z, job
`4728334a-3fc4-48ce-8957-c9c4b82e7dc4`, 2026-12-05 05:41Z: 8,785 bars upserted
(idempotent re-writes of bars already held). Per-session received counts and
missing ranges after the run are **identical** to before:

| Session | Before | After | Missing (unchanged) |
| --- | --- | --- | --- |
| 2026-11-25 | 1370/1380 | 1370/1380 | 04:59–05:09Z (seam) |
| 2026-11-26 | 359/1380 | 359/1380 | seam + Thanksgiving closure (see below) |
| 2026-11-27 | 211/1380 | 211/1380 | early-close session (see below) |
| 2026-11-30 | 1369/1380 | 1369/1380 | Sun-open 23:00–23:10Z + 04:59Z (1 bar) |
| 2026-12-01 | 1370/1380 | 1370/1380 | seam |
| 2026-12-02 | 1366/1380 | 1366/1380 | seam + 09:04–09:08Z (Yahoo nulls, all windows) |
| 2026-12-03 | 1370/1380 | 1370/1380 | seam |
| 2026-12-04 | 1370/1380 | 1370/1380 | seam |

/levels before/after (as_of 15:00Z on each session): Dec 2, 3 and 4 each
compute the same 6 levels (globex_open, pdc, rth_open/high/low/close) and
withhold the same 15 keys (pdh, pdl, onh, onl, week_high, week_low,
adr_high/low, adr_inner_high/low, pp, r1, s1, r2, s2 — all "gaps"). The
acceptance target — levels computing on a fuller archive — cannot be met
until a source that holds the seam minutes lands; see the remedy below.

**Why no other source could fill them in this lane:** TradingView delivered
zero bars in December (the Dec 1–4 candle rows are 100% yahoo_finance — the
Bar Streamer was not pushing). Databento batches live under
/home/chriswstubbs/data/databento on the dark GCP VM, and a fresh batch
covering Nov 25 – Dec 4 needs Chris's Databento download; nothing on pop
holds those minutes.

## The remedy (owner action, existing machinery, no new code needed)

Download a Databento GLBX.MDP3 trades batch for MES.FUT covering sessions
2026-11-25 → 2026-12-04, convert with scripts/databento/trades_to_1m.py and
load with scripts/databento/load_databento.py --from-session 2026-11-25
--to-session 2026-12-04. Databento rows (rank 3) fill every seam minute,
coverage reconciles complete, and the withheld levels compute on the next
reads. Durably: a recurring Databento batch is the only completeness source
for future sessions; a live TradingView streamer (rank 2) would also fill
the seam as it happens.

## Adjacent observations (not fixed here)

- Nov 26/27 "partial" is mostly exchange closure (Thanksgiving + early
  close) that the expected-minutes model does not know (OD-35 territory) —
  those minutes never traded. The classifier correctly attributes only
  04:59–05:08Z of Nov 26 to the seam.
- Nov 30's Sunday-open block (23:00–23:09Z): Yahoo serves nothing there in
  any window. Indistinguishable from a genuinely tradeless Thanksgiving-
  weekend open without Databento.
- Interior archive holes are only re-fetched by the bounded repair path,
  never by ordinary reads (W20 write-through persists outside the span
  only). Immaterial for the seam (Yahoo can never fill it) but worth
  knowing for transient holes.
