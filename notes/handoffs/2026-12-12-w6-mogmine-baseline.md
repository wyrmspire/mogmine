# Wave 6 MogMine preserved baseline and next consumer seam

12 December 2026. Assigned scope: prepare isolated product baseline and inspect existing consumers; no feature code changes or test execution.

## Baseline and preservation

- Created and attached `C:/Users/wyrms/.codex/worktrees/w6-convergence/mogmine`, branch `integrate/w6-mine`, from `3233fa0477b115a1eba54d10eea0f8b0cb329351`.
- `git merge-base --is-ancestor origin/main HEAD` exited 0. `git rev-list --left-right --count origin/main...HEAD` returned `0 8`; origin is `1dbd5e3a2e0b98e2ae08f3f24d8d3209ab3ccf1c`.
- Eight local commits include interaction/coverage, canonical artifact loader, findings skill, simulated bundles, daily-flow skills and simulated acceptance; two are merges. No product history needs import from the research fork.
- `git diff --exit-code origin/main HEAD -- app/api/v1/market/tradingview-positions app/api/v1/market/tv-position-lifecycles lib/tv-positions lib/auth.ts lib/trades.ts lib/r-size.ts lib/persistence/supabase-adapter.ts` exited 0. These protected intake/accounting/persistence paths retain upstream bytes at this baseline.
- Primary checkout's existing `printcode.cmd` and `printcode.sh` edits remain untouched. No primary branch switch, reset, merge, push or deployment occurred.
- Reused existing dependency installation through a worktree `node_modules` junction to `C:/Users/wyrms/mogmine/node_modules`. No installation or manifest change. Coordinator owns boundary tests.

## Actual consumers and gaps

`lib/agent/strategy-lab-run.ts:105` is the actual authenticated POST handler. `gate` opens read scope; journal commands resolve the owner. Existing trade mode reads `commands.read("trades", parsed.tradeId)` at line128 and checks practice namespace/cursor through line145 onward. It passes pure market/limited trade evidence to `executeSkills` at line191. The executor is deliberately not an I/O or owner-record resolver.

`lib/strategy-lab/skills/daily-flow.ts` calls `buildPremarketContextBundle` without session, instrument, cutoff or explicit artifact selection; its EOD computation supplies `trades: []`. These are active simulated prototypes and not an authorized-record daily review. `lib/daily-flow/premarket-context.ts` forwards its optional `bridgeLevelsetId` into `loadBridgeLevelset`. `lib/bridge-artifacts/levelset-loader.ts:104` falls back to the first levelset manifest entry. The manifest has only Nov24 MES, source `781a2c5`; the findings export is source `d7f16f2`. Thus a valid SHA proves bytes, not requested-session correctness or authoritative research completeness.

`lib/daily-flow/eod-review-summary.ts` accepts `SimulatedTradeRecord[]` containing caller-provided `netR` and hardcodes mode simulated. It must not be relabeled operational and fed raw owner records without an explicit adapter preserving existing derived money/R semantics. `commands.list` / scoped list already support trades filtered by session date, account and replay scope; use that existing consumer boundary rather than adding a new persistence system.

## Smallest next edit package for coordinator allocation

1. **Session selection lane:** own `lib/bridge-artifacts/levelset-loader.ts`, `lib/daily-flow/premarket-context.ts`, session-selection tests and documentation. Add explicit instrument/session/as-of selection against manifest entries; validate parsed artifact session/cutoff/schema against the selected entry, fail unavailable on absent/wrong/future context, and never silently fall back to the historical specimen. Preserve an explicit fixture-only call path if existing demonstration tests need it. Do not expose arbitrary local file paths.
2. **Consumer/context wiring lane (coordinator shared interface):** own `lib/agent/strategy-lab-run.ts`, `lib/strategy-lab/execute.ts`, `lib/strategy-lab/types.ts`, `skills/daily-flow.ts` and exact API/executor tests. Freeze an optional read-only daily context contract before dispatch. Populate requested session from existing validated request/trade/session clock, preserve replay cursor and namespace, and resolve owner records in the gated command layer. The pure skill consumes the resolved context; it never opens Supabase itself.
3. **Authorized review adapter lane:** after the shared context exists, own a new pure adapter plus `lib/daily-flow/eod-review-summary.ts` and tests. Reuse existing derived trade/R/account contracts; null R remains unknown, frozen R wins, no summing arbitrary inferred R. Distinguish absent record context from a verified empty session. Label simulated/trading/practice explicitly and retain entry/manage/after-exit clocks. Do not introduce journal writes.
4. **Research content lane:** export/import the recovered authoritative ledger and supporting source citations on the reconciled docs baseline; preserve grade, failed/inconclusive/not-run state, promotion/supersession and publication-known time. Own exporter plus versioned manifest/export entries separately from loader/consumer lane to avoid overlap. Historical decision-time retrieval must withhold research not then available.

Acceptance should include actual handler requests with injected authorized stores: correct historical session; missing/wrong artifact; future cutoff/replay leakage; owner/account mismatch; authorized nonempty and verified-empty trade lists; missing stop/R. Actual-owner API reads and persistence are separate acceptance gates. Existing authentication/owner isolation, production deployment, database migrations, plan-save stages, memory confirmation and TradingView protections remain in force.

This branch contains only this handoff. It is a preserved engineering baseline, not a claim of completed operational integration.
