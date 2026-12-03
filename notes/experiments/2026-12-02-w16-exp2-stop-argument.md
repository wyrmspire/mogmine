# EXPERIMENT 2 — Stop argument (EXPERIMENT)

Date: 2026-12-02. Hypothesis: a stop that respects structure is safer than an early stop, but structure alone is not a universal rule. Sample n=3 real MES journal trades, deliberately selected to include one sound structural stop, one premature-stop case, and one counterexample; selection used recorded stop history and archived-candle availability, not outcome.

## Cases and evidence

- **Sound structural stop — `trade-20261123-a` (LONG 7137, 13:55Z).** User-reported history says the stop was trailed to the 08:25 AM candle's low after favorable expansion; this is history, not a reconstructed fact. Archived `MES=F` coverage: 1m request `GET /api/v1/candles?symbol=MES&from=2026-11-23T13:45:00Z&to=2026-11-23T14:08:00Z&timeframe=1m` = 23/23, no gaps; 5m = 4/4, no gaps. Candle observation confirms archived reach/context only; it does not prove the trader's exact stop decision.
- **Premature stop — `trade-20261123-b` (SHORT 7268, 16:32Z).** User prose says entry was before the 5m close to avoid losing the position; stored stop was 7283. Archived coverage from `16:22Z` to `16:42Z`: 1m 20/20 and 5m 3/3, no gaps. The later stop outcome is hindsight; the candles cannot establish the decision-time rationale or within-bar ordering.
- **Counterexample — `trade-20261123-c` (LONG 7263, 20:13Z).** User history says price had respected VWAP and MOC volatility took the manual exit. Archived coverage from `20:03Z` to `20:23Z`: 1m 20/20 and 5m 3/3, no gaps. This challenges “always use the obvious structure” because context and event volatility can invalidate a simple stop rule.

## Visual argument

Comparable light-theme SVG panels rendered by `POST /api/v1/charts/render` (server-framed from stored trade and archived candles):

- [sound structural stop](2026-12-02-w16-exp2-sound-structural-stop.svg)
- [premature stop](2026-12-02-w16-exp2-premature-stop.svg)
- [counterexample](2026-12-02-w16-exp2-counterexample.svg)

The panels use flat light zones, dashed levels, red resistance, green support, turquoise settlement, and small right-edge labels. No excursion readouts or derived numbers were added. Three renders plus prose are inadequate to show within-bar ordering, the trader's exact stop-placement intention, or a counterfactual outcome; the API exposes archived OHLC coverage but not an order-book/tape or a sealed decision snapshot. Any hypothetical claim would therefore be unsupported, so none is drawn.

## Production writes and read-backs

- `POST /api/v1/records/journal_entries` (idempotency `exp2-journal-20261202`), then `GET /api/v1/records/journal_entries/exp-20261202-w16-exp2-stop-argument`: ID `exp-20261202-w16-exp2-stop-argument`, kind `observation`, body/refs persisted unchanged.
- `POST /api/v1/records/memories` (idempotency `exp2-memory-20261202`), then `GET /api/v1/records/memories/mem-20261202-exp2-stop-argument`: ID `mem-20261202-exp2-stop-argument`, status `candidate`, kind `lesson`, evidence refs persisted. No confirmation claimed.

## Result, silence, and friction

Bounded evidence supports distinguishing reported structural management from premature entry/stop timing, while the third case prevents a universal detector. No software proposal follows. Silence: no classification is claimed for exact stop intent where the record and candles cannot establish it.

Provisional friction counts: intelligence 1 (history, candle observation, and hindsight remain separable but underpowered); ergonomics 1 (six candle requests are needed for three cases); expression 2 (renderer cannot express within-bar ordering or unsupported counterfactuals without implying certainty). No direct database access or derived fields were used.
