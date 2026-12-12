# Wave 4 Lane D1: Supervised Simulated Day

Date: 2026-12-12  
Branch: `feat/w4-daily-day`

## 1. Simulated Daily Flow Mapping (`plan -> observe -> trade capture -> review -> coach`)

1. **Plan (`buildPremarketContextBundle`)**: Loads canonical Bridge levelset-5 (`lib/bridge-artifacts/levelset-loader.ts`) and research findings (`lib/strategy-lab/skills/findings.ts`) into a typed `PremarketContextBundle` (`lib/daily-flow/premarket-context.ts`).
2. **Observe (`levelInteraction@1`)**: Evaluates `levelInteraction.preflight` + `levelInteraction.compute` (`lib/strategy-lab/skills/interaction.ts`) against the canonical Bridge levelset (`bridgeLevelsetId`) on 1m bars.
3. **Trade Capture (`SimulatedTradeRecord`)**: Captures simulated trade outcomes (`id`, `symbol`, `side`, `entryPrice`, `exitPrice`, `stopPrice`, `netR`, `levelKey`, `note`) isolated from executed/live trades.
4. **Review & Coach (`buildEodReviewSummary`)**: Reuses the `PremarketContextBundle` and simulated trades (`lib/daily-flow/eod-review-summary.ts`) to produce a structured `EodReviewSummary` with win/loss/scratch counts, net R, referenced findings, observed level interaction, and coaching prompts.

## 2. Bounded Integration Gaps Closed

1. **Premarket Context Bundle (`lib/daily-flow/premarket-context.ts`)**: Bridges canonical Bridge levelset-5 (`levels_used`, `adr` proximity zones), `researchFindings@1`, and optional `levelInteraction@1` into a single typed premarket bundle.
2. **EOD Review Summary (`lib/daily-flow/eod-review-summary.ts`)**: Reuses `PremarketContextBundle` + simulated trade records + coach notes to generate a deterministic EOD review summary and coaching prompts.

## 3. Supervised Simulated Day Output

Fixtures used:
- Levelset: `2026-11-24-levelset5-fe89c071931b`
- Findings: `findings-export-v1` (via `runResearchFindings`)
- Simulated interaction: `levelInteraction@1` on `onh` across 15 synthetic 1m bars (`2026-11-24T14:30:00Z`–`14:44:00Z`)
- Simulated trade: `sim-trade-1` (`ES` long, `+2.0R`, `onh`)

Real output:

```text
PREMARKET:
Session 2026-11-24 (cutoff 2026-11-24T14:25:00.000Z, ADR 207.45, Globex open 7271.00)
Canonical levels: 28 loaded; ADR proximity zones: 2
Research findings: 3 of 57 matched
Level interaction (onh): neither (latest close below)

EOD:
# EOD Simulated Review — 2026-11-24
- Mode: simulated (hypothetical; isolated from executed trades)
- Planned canonical levels: 28 | ADR zones: 2
- Findings referenced: F-001, exp-001-run-1, d0a765ca-87f1-4a2f-99a0-3578ae60a6eb
- Trades: 1 (1W / 0L / 0S) | Net R: +2R
- Level interaction: neither (below)
- Coaching prompts:
  - Compare trade timing against observed level interaction (neither (below)).
  - Respect ADR proximity band on afternoon extension.
```

## 4. Next Prospective-Capture Persistence Gate

Per the existing persistence design (`docs/26-persistence-contract-and-db-readiness.md`):
- **No backfill** of historical intentions or simulated runs.
- **No DB migrations** in this lane.
- **Next gate**: When prospective capture is wired to persistence, simulated daily bundles (`PremarketContextBundle`, `EodReviewSummary`) must be stored in an isolated `practice` / `simulated` workspace scope with explicit `mode: "simulated"` (never mixed into live `trading` totals or review queues) and validated through the existing sanitizer/store contract.
