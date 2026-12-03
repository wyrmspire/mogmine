# EXPERIMENT 1 — Confirmation review

Date: 2026-12-02. Hypothesis: entries are taken before confirmation. Competing explanations: poor location and wrong regime. Sample: n=3 non-sample MES trades selected to span an early news impulse, late-session reversal entry, and replay failed-push long; selection used explicit pre-trade wording and available archived evidence, not outcome.

## Decision-time evidence (sealed at entry)

- `trade-20261123-a`, entry 13:55Z, LONG 7137: archived `GET /api/v1/candles?symbol=MES&from=2026-11-23T13:45:00Z&to=2026-11-23T14:08:00Z&timeframe=1m` and `5m`; ticker `MES=F`, coverage 23/23 and 4/4 (no gaps). Entry-minute 1m OHLC `7085.75/7156/7083.75/7148.75`; active 5m OHLC `7085.75/7202.25/7083.75/7199`. Immediate expansion was already present; waiting for the next close would have forfeited favorable movement.
- `trade-20261123-b`, entry 16:32Z, SHORT 7268: same candle calls with 1m coverage 20/20 and 5m 3/3 (no gaps). Entry-minute 1m OHLC `7270.75/7272/7265.75/7268`; active 5m OHLC `7274.25/7276/7265.75/7273.5`. Pre-trade prose explicitly says entry before close; the next 5m close was 16:35Z while price moved sharply down.
- `trade-20261023-a`, entry 13:43Z, LONG 7668.75: calls `from=2026-10-23T13:33:00Z&to=2026-10-23T13:53:00Z`; 1m coverage 20/20 and 5m 3/3 (no gaps). Entry-minute 1m OHLC `7663.25/7669.25/7662.25/7669`; active 5m OHLC `7654.5/7670.25/7653.75/7668`. Confirmation was thin; the later stop is hindsight, not decision evidence.

## Result

The explicit counterexample search found waiting would have hurt the first two sampled entries. The third is a counterexample to a universal timing detector: weak confirmation coincided with a failed location/trend context. Bounded evidence supports timing as one factor but cannot distinguish it from location or regime. No universal mistake detector or stronger lesson is claimed. Hindsight (exit outcomes) is kept separate from the decision explanation. No chart artifact was produced: the sealed OHLC evidence was sufficient and a hypothetical panel would add little.

## Production records

- `POST /api/v1/records/journal_entries` with idempotency key `exp1-journal-20261202`; read back via `GET /api/v1/records/journal_entries/exp-20261202-w16-exp1-confirmation`: persisted `kind=observation`, `tags=[EXPERIMENT,confirmation-review,decision-time]`, three trade refs, and body unchanged.
- `POST /api/v1/records/memories` with idempotency key `exp1-memory-20261202`; read back via `GET /api/v1/records/memories/mem-20261202-exp1-confirmation-timing`: persisted `status=candidate`, `kind=lesson`, four evidence refs, and agent provenance. It was not confirmed.

## Limitations and friction

Small, deliberately selected sample; no order-book or pre-entry level archive; Yahoo bars establish OHLC reach but not within-bar order. No missing-bar gaps in queried windows. Friction tags: intelligence—distinguishing confirmation from location/regime remains underpowered; ergonomics—API requires separate 1m/5m windows per trade; expression—hypothetical chart omitted because it would risk implying unsupported counterfactual precision.
