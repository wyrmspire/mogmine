# Wave 23 Lane A — settlement inputs

Implemented the settlement input path for PDC and floor pivots. The root cause was that `computeLevelsFromInputs` already required `prior_session.settle`, but production callers never supplied a settlement quote and the agent payload did not classify the six settlement-derived keys as withheld.

Settlement is the CME daily settlement sourced from Yahoo's `1d` close, never the last intraday close. Per LV-02, Yahoo daily bars use the Globex START date: for prior session `P`, the selected bar is the one whose plain America/New_York calendar date equals the ET calendar date of `equityIndexSessionBounds(P).open`. The quote is `{ symbol, sessionDate: P, availableAt: equityIndexSessionBounds(P).close, price, source: "Yahoo 1d close", isProxy: false }`.

When no settlement is available, missing `pdc`, `pp`, `r1`, `s1`, `r2`, and `s2` are withheld as `no-settlement`, window `prior session`, with zero missing bars. When settlement exists but prior-session 1m coverage is incomplete, the missing keys use the prior-session coverage reason (`not-yet`, `no-bars`, or `gaps`) and missing count. A settlement quote can therefore compute PDC while incomplete candle coverage still withholds the pivots.

Changed files:

- `lib/levels.ts` — exported `SettlementQuote`.
- `lib/market-data/yahoo.ts` — added cleaned Yahoo v8 `1d` loader.
- `lib/agent/settlement.ts` — pure LV-02 picker, Yahoo source, lazy default source.
- `lib/agent/levels.ts` — injected settlement source, withholding, coverage, and production wiring.
- `lib/level-withheld.ts` — settlement key/reason helpers and text.
- `lib/chart-svg/resolve.ts` — chart resolver uses the default settlement source.
- `lib/agent/openapi.ts` — documented `no-settlement`.
- `lib/__tests__/agent-levels-settlement.test.ts` — worked values, null/throwing source, gaps, and LV-02 picker tests.
- `notes/handoffs/2026-12-04-w23-a-settlement.md` — this handoff.

Line-count note: `lib/agent/levels.ts` is 426 before and 434 after, remaining under the 450-line target. `lib/agent/openapi.ts` is 463 before and 463 after (the one-word replacement preserved its existing grandfathered length); no production file crossed 450 because of this change.

Verification:

- `nice -n 10 node --test --test-concurrency=2 lib/__tests__/agent-levels-settlement.test.ts lib/__tests__/agent-levels.test.ts lib/__tests__/level-withheld.test.ts lib/__tests__/levels.test.ts lib/__tests__/week-levels-loading.test.ts lib/__tests__/server-import-graph.test.ts` — 6 suites, 6 passed, 0 failed.
- `nice -n 10 npm run typecheck` — passed (`tsc --noEmit`).
- `nice -n 10 npm run check:file-length` — sandbox failure: its script's `spawnSync git` was rejected with `EPERM`; the script nevertheless listed tracked files and no changed production file over the target. `lib/agent/levels.ts` was independently counted at 434 lines.
- `git diff --check` — passed.

The required proof script was written to `/tmp/w23a-proof.ts` and output to `/tmp/w23a-proof.txt`. Running `node /tmp/w23a-proof.ts` reached the production candle loader but failed with `Market data is unavailable. Try again.` because network/Yahoo access is blocked in this sandbox; no workaround was used.

Decisions and follow-ups:

- The client trade-chart path (`tradeLevelReport` in `lib/chart-levels.ts`) still never supplies a settlement, so PDC/pivots remain candle-missing there; this is outside Lane A scope.
- `lib/chart-svg/theme.ts` maps the settlement family to `#4FB3A9` by name; verified, not rebuilt.

## Coordinator addendum (Tappy, at review)

Two fixes applied by the coordinator after Codex's run, both disclosed in the PR:
1. The dynamic `await import("./settlement.ts")` in handleLevelsRequest became a static import. `LevelsSettlementSource` now lives in `lib/agent/settlement.ts` (typed on `SettlementQuote["symbol"]`, so no import cycle), and `lib/agent/levels.ts` re-exports it. The #185a import-graph suite passes with the static wiring.
2. `lib/agent/openapi.ts`: the same paragraph Codex updated still claimed "PDC and the floor pivots are not computed here (no settlement input is loaded)" — corrected to state they read the Yahoo 1d settlement and are withheld with reason `no-settlement` when it cannot be loaded. Also removed a now-unused `SettlementQuote` import from `lib/agent/levels.ts`.

Proof, run by the coordinator from an unrestricted shell (Codex's sandbox had no network): `buildAgentLevels` over the production candle loader + `defaultSettlementSource()` for MES session 2026-11-23:
- Entry as-of 2026-11-23T14:31:00Z and chart-end 21:59:00Z both compute **pdc = 7197.25**. Independently cross-checked: Yahoo's live `1d` bar labelled 2026-11-19 closes at 7197.25 — the LV-02-correct bar for prior session Fri 2026-11-20.
- The five pivots are withheld BY NAME at both as-ofs (reason `gaps`, window `prior session`, 10 missing bars): the archived Fri 2026-11-20 session is 10 bars short of complete, so its H/L cannot be stated — PDH/PDL are withheld for the same gaps in the same payloads. Pivot resolution itself is proven by the co-delivered worked-example test (docs/12 §3: PP 7619.75, R1 7692.25, S1 7568.25, R2 7743.75, S2 7495.75) against a complete prior window.
- Coordinator verification: targeted suites 43/43 pass (agent-levels-settlement, agent-levels, level-withheld, levels, week-levels-loading, server-import-graph), typecheck clean, check:file-length exit 0.
