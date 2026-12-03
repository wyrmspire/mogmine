# EXPERIMENT — W16 Exp4 fresh resumption

## Recovered state

Recovered only from the live briefing, guide, and candidate memory `mem-20261203-w16-exp4-resumption-package`. Procedure: verify each referenced trade against archived 1m/5m candles; seal analysis at the decision cursor; compare confirmation timing with location/regime; require counterexamples; keep reported history, candle observation, and hindsight distinct. Hypotheses were H1 (entries before confirmation), H2 (poor location explains weak cases), and H3 (wrong regime explains weak cases).

Recovered evidence references: Exp1 confirmation journal and trades `trade-20261123-a`, `trade-20261123-b`, `trade-20261023-a`; Exp2 stop-argument journal and counterexample `trade-20261123-c`; Exp3 blind-teaching journal, unseen `trade-20261130-a`, and Practice pass `pass-20261130-am`.

## Followed evidence and candle proof

Followed Exp2 journal and `trade-20261123-c` (MES, long). `POST /checks/trade` reported complete archived Databento 1m hold coverage. Entry 7263 at `2026-11-23T20:13:00Z` was plausible in the stated minute. Exit 7255 stated at `20:55Z` was shifted to `20:56Z` because 7255 did not trade in the stated minute. This is candle-time alignment only; it does not rewrite the decision-time history or prove why the manual MOC-volatility exit occurred. The trade readback remains `exit_reason=manual`, with the recorded commentary preserved.

## Boundaries, open questions, and gaps

Counterexamples recovered: waiting for confirmation reportedly hurt trades a and b; the weak-confirmation loss also had location/trend context; the unseen teaching case tied prose and sealed challenge. No larger sealed sample separates timing, location, and regime. Open questions remain whether decision-time levels exist, whether an entry-aligned cursor improves discrimination, and whether an agent can recover evidence without prior notes.

Unrecoverable items, classified:

- Memory gap: exact decision-time level evidence and the trader's causal stop/exit rationale are not in the bounded memory package.
- Evidence-reference gap: no 5m candle reference or directly reachable render was supplied for the followed trade; the available check established 1m coverage only.
- Retrieval gap: direct candle subresources under the trade URL were unavailable (404); recovery depended on `/checks/trade` rather than a candle listing endpoint.

Friction (provisional): intelligence — timing cannot be separated from location/regime at n=3; ergonomics — candle endpoint discoverability is weak; expression — compact API findings need explicit decision-time/hindsight labels.

