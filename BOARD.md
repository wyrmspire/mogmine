# BOARD.md — Work Order, Active Wave & Tactics

> The board says **what to do next and how agents share the work**. Long-range tracks and design standards (`DS-01`–`DS-12`) live in [ROADMAP.md](ROADMAP.md). Priorities and locked R rules live in [MOGMINE-BLUEPRINT.md](MOGMINE-BLUEPRINT.md). Settled decisions live in [DECISIONS.md](DECISIONS.md). Detailed specs live in `docs/`.
>
> **Only the planner / integrator edits this file.** Workers read it and never edit `BOARD.md`, `ROADMAP.md`, `NOTES.md`, or `DECISIONS.md` in a feature branch.

---

> **Priority (owner, 2026-11-29): account scope comes first.** The app splits trades into "real" and "replay" with a different rule on each screen; with many real and practice accounts this must become one rule before more screens copy the old ones. Plan, inventory and owner decisions: [docs/30-account-scope.md](docs/30-account-scope.md). Do not add new `isReplayAccount` / `includeReplay` filtering; route new trade lists through `filterToAccountView` (`lib/account-view.ts`).

## 0. Handoff Context for Planner (2026-11-28)

**2026-11-28 `main` convergence (`3b27d9a`).** `docs/codebase-audit-roadmap` (`1cb660d`, `d473e43`, and the verified 2026-11-28 candle-truth & recovery wave `3b27d9a`) is now fast-forward merged onto `main`. Stale Linux worktrees, `stash@{0}`, and superseded `fix/excursions-seed` have been cleaned up.

1. **What landed on `main` through `3b27d9a`:**
   - **Data truth, archive & recovery:** `/api/market-data/status` + `<ArchiveStatusCard />` (`RM-A4`), `POST /api/v1/market/top-up` (`RM-A11` route; OpenAPI pending), `POST /api/v1/market/tradingview` (§7.6 forward-only gap filler), Strategy Lab canonical reads from `mogmine_market_candles` + drop migration (`RM-A14`), partial Yahoo persistence, journal quarantine/recovery safeguards, separated fill vs. session evidence, inside-bar MFE/MAE excursions, and focused cross-surface/replay suites.
   - **Agent write safety & trust:** `Idempotency-Key`, `If-Match`, `X-Request-Id`, audit columns (`RM-A7`), Shield API isolation (`RM-A8`), `untrusted-text.ts` + HR-13 (`RM-K5`), `"by agent"` provenance (`RM-K1`), and `GET /api/v1/review-queue` (`RM-D5`/`RM-K2`).
   - **Today cockpit, charts & learning integrity:** `NextActionsCard` (`RM-C1`), `SessionSummaryCard` (`RM-C2`/`C5`), `CurrentFocusCard` (`RM-C3`), pre-session plans in `DayReviewScreen` (`RM-D2`), contrast token ramp (`RM-B1` tokens), filled grayscale candle cues + 1px zoom (`RM-B2`/`RM-E2`), Feed `J`/`K` keyboard nav (`RM-F3` partial), Playbook version history (`RM-I1`), Strategy Lab slippage/governance metadata (`RM-B4`/`RM-J2`/`J3`/`J6`/`J7` base), and `docs/27`–`29`.
2. **External rollout still pending (owner / ops):**
   - Apply `20261127010500_mogmine_agent_write_safety.sql`, `20261128141045_add_tradingview_market_source.sql`, and `20261128141048_retire_legacy_bars_table.sql` on `showmob-dev`.
   - Set `TRADINGVIEW_WEBHOOK_SECRET` in Vercel, deploy, confirm the Pine payload against `app/api/v1/market/tradingview/route.ts`, then enable the TradingView alert.
3. **Important guardrails tests enforce automatically:**
   - `lib/__tests__/auth.test.ts` enforces a strict allowlist of files allowed to reference `SUPABASE_SERVICE_ROLE_KEY` or call `createClient(`.
   - `npm run check:file-length` enforces the 450-line production file target (14 grandfathered files currently over 450, including `StrategyLabWorkspace.tsx` at 453 and `journal-commands.ts` at 453). Keep new logic in focused modules (`≤ 450` lines).

---

## 1. Up next (ordered strictly by `MOGMINE-BLUEPRINT.md §3` & `ROADMAP.md`)

Workers take the **first row whose status is `ready`** (or take their assigned lane in `§1b` during a multi-lane `boardinit` wave) with no assignee and no `claim/<id>` branch on `origin`.

> **⚠ Shared-file safety:** Re-read any file immediately before editing and apply targeted replacements only — never overwrite a whole file from stale memory.

| # | Roadmap ID | Item | Spec / Files | Size | Wave | Status |
|---|---|---|---|---|---|---|
| 1 | `RM-A4` | Archive health endpoint (`/api/market-data/status`) + `<ArchiveStatusCard />` in Tools | [ROADMAP §2](ROADMAP.md#2-track-a-data-truth-sync-safety-and-the-candle-archive-first), DS-11 | S | W6 | `done (1cb660d)` |
| 2 | `RM-A11` + `RM-A14` | Agent `POST /api/v1/market/top-up` + Strategy Lab canonical archive read & drop `mogmine_bars_1m` | [ROADMAP §2](ROADMAP.md#2-track-a-data-truth-sync-safety-and-the-candle-archive-first) | M | W7-L1 | `done (MM-W7; migration rollout pending)` |
| 3 | `RM-A7` | Agent API write safety (`Idempotency-Key`, `If-Match`, `X-Request-Id`, audit columns) | [ROADMAP §2](ROADMAP.md#2-track-a-data-truth-sync-safety-and-the-candle-archive-first), docs/26 §8 | M | W6 | `done (1cb660d)` (migration rollout pending) |
| 4 | `RM-A8` + `RM-K5` | Shield API isolation (`strategy-lab.ts`) + untrusted user prose metadata & HR-13 | [ROADMAP §2, §4K](ROADMAP.md#track-k-agent-api-read-models-and-human-ai-trust) | S | W6 | `done (1cb660d)` |
| 5 | `RM-A9` | Operation-specific OpenAPI 3.1 request schemas + `/api/v1/market/top-up`, `/tradingview`, `/review-queue`, `/session` docs | [ROADMAP §2](ROADMAP.md#2-track-a-data-truth-sync-safety-and-the-candle-archive-first), `lib/agent/openapi.ts` | M | W7-L1 | `done (MM-W7)` |
| 6 | `RM-A12` | Browser storage persistence (`navigator.storage.persist()`) + calm iOS Safari 7-day warning | [ROADMAP §2](ROADMAP.md#2-track-a-data-truth-sync-safety-and-the-candle-archive-first), DS-11 | S | W7-L2 | `done (MM-W7)` |
| 7 | `RM-C4` + `RM-D1` | `GET /api/v1/session?date=&account_id=` read model + `daily-review-sync-api.test.ts` | [ROADMAP §4C, §4D](ROADMAP.md#track-c-today-the-human-checkpoint--attention-allocator), Blueprint §3.5–3.6 | M | W7-L3 | `done (MM-W7)` |
| 8 | `RM-B1` gate + `RM-B6` gate + `RM-B3`/`N2`–`N6` | Merge-blocking `contrast.test.ts` + APCA token lifts + `canvas-primitives-audit.test.ts` + stale doc parity (`docs/20`, `docs/06`, `docs/01`) | [ROADMAP §3, §6](ROADMAP.md#3-track-b-design-hygiene--perceptual-precision-wave-7), DS-01, DS-02 | M | W7-L4 | `done (MM-W7)` |
| 9 | `RM-B5` + `RM-F3` | `formatRateWithCount(num, den)` denominator/`"early"` sweep + `ReviewScreen.tsx` `J`/`K`/`Enter`/`Esc` keyboard nav | [ROADMAP §3, §4F](ROADMAP.md#3-track-b-design-hygiene--perceptual-precision-wave-7), DS-03, DS-09 | M | W7-L5 | `done (MM-W7)` |
| 10 | `RM-H1` + `RM-H2` | Separate `Account Guardrails` from `Skill Challenges` + allow planned, reviewed no-trade sessions to advance Clean Run | [ROADMAP §4H](ROADMAP.md#track-h-challenges-and-account-guardrails), DS-04 | M | W7-L6 | `done (MM-W7)` |
| 11 | `RM-E5` + `RM-G4` + `RM-J5` | Full consumer-matrix `cross-surface-truth.test.ts` + `replay-isolation.test.ts` + Strategy Lab `ambiguous-stop` policy & count | [ROADMAP §4E, §4G, §4J](ROADMAP.md#track-e-trade-detail-chart-and-financial-truth) | M | W7-L7 | `done (MM-W7)` |
| 12 | `RM-C1` + `C2` + `C3` + `C5` | Today cockpit (`NextActionsCard`, `SessionSummaryCard`, `CurrentFocusCard`, exception-only data confidence) | [ROADMAP §4C](ROADMAP.md#track-c-today-the-human-checkpoint--attention-allocator), DS-08 | M | W6 | `done (1cb660d, d473e43)` |
| 13 | `RM-D2` + `RM-D5` + `RM-K1` + `RM-K2` | Plans in DayReview + `lib/review-queue.ts` + `/api/v1/review-queue` + `"by agent"` provenance | [ROADMAP §4D, §4K](ROADMAP.md#track-d-review-and-the-daily-loop), DS-06 | M | W6 | `done (1cb660d, d473e43)` |
| 14 | `RM-I1` + `RM-B4` + `RM-J2`/`J6`/`J7` | Playbook versions + Strategy Lab slippage, hypothetical, searched variants & session-cluster metadata | [ROADMAP §4I, §4J](ROADMAP.md#track-i-playbooks), DS-05 | M | W6 | `done (1cb660d)` |
| 15 | `RM-B8` + `RM-B9` + `RM-B10` + `RM-M4` | Component consistency, screen-state polish, responsive visual regression & accessibility audit | [ROADMAP §3, §4M](ROADMAP.md#3-track-b-design-hygiene--perceptual-precision-wave-7), DS-09–11, #303 | M | W9 | `done (MM-W9)` |
| 16 | `RM-E6` | Mobile Trade Detail hierarchy & progressive disclosure (chart + entry/exit/stop/R first) | [ROADMAP §4E](ROADMAP.md#track-e-trade-detail-chart-and-financial-truth), DS-10, #303 | M | W9 | `done (MM-W9)` |
| 16a | `RM-F4` + `RM-J3` UI + Hardening | Sample/demo lifecycle controls, Strategy Lab held-out validation split UI, archive/TV coverage reconciliation, Strategy Lab per-candle source provenance, scoped `/api/v1/session`, file-length splits | [ROADMAP §4F, §4J](ROADMAP.md#track-f-feed-journal), #302 | L | W8 | `done (2edd1ae)` |
| 17 | `RM-E4` + `RM-J1` | Integer-cent `commission_cents` on trades and Strategy Lab runs, showing Gross R and Net R everywhere | [ROADMAP §4E, §4J](ROADMAP.md#track-e-trade-detail-chart-and-financial-truth) | M | W10 | `blocked (owner per-side rate)` |
| 18 | `RM-E1` + `RM-E3` + `RM-L1` + `RM-M3` | Blueprint §6 11-step end-to-end acceptance walk + real-phone checks (`blueprint-acceptance-e2e.test.ts` automated in `MM-W9`) | [MOGMINE-BLUEPRINT §6](MOGMINE-BLUEPRINT.md#6-end-to-end-acceptance-scenario-0-of-11-verified) | M | W10 | `review` (automated E2E green; real-phone sign-off pending owner) |

### 1a. Owner-gated / blocked items (do NOT pick up without owner decision)

| Roadmap / Issue | Item | Blocked on |
|---|---|---|
| `RM-A5` | Backfill Jan 25 – Aug 24 2026 Databento 1m Parquet bars | Owner upload from conversion machine |
| `RM-A6` / `#65` | CME holiday & early-close session calendar (`closed` vs `missing`) | Owner (`OD-35`) |
| `RM-A13` | Cross-device delete vs. edit conflict policy (keep re-create vs `deleted_at` tombstones) | Owner (`ROADMAP §5`) |
| `RM-C3` | Today `"Current focus"` pinned line | `RM-K1` provenance; schedule immediately after RM-K1 lands |
| `RM-D3` | Blind review experiment on trades > 7 days old | Owner experiment (`BET-03`, `OD-25`) |
| `RM-D4` | Review tab badge: number vs dot | Owner (`ROADMAP §5`) |
| `RM-F2` | Nav display labels `Feed → Journal` and `Tune → Tools` | Owner (`ROADMAP §5`) |
| `RM-G1`–`G3` | Drill ground truth decoupled from `r` + false-take/false-pass + live transfer metric | Owner label rule (`ROADMAP §5`) |
| `DC-3`–`DC-7` | Discretionary call sheet UI, chart pins, grading, score | Owner (`OD-52`) |
| `OD-55` | `5m` fallback for Yahoo `1m` Globex gaps in session levels | Owner (`OD-55`) |
| `RM-M1` / `#22`, `RM-M2` | Real-phone performance budgets & dark-room APCA check | Owner real phone |

**Never take:** owner-question issues (`#5`–`#9`, `#23`, `#24`, `#39`), parked broker work (`#43`, `D-009`), `#70`, `#123`, or parked roadmap items (`RM-A3`, `RM-A10`, `RM-I2`, `RM-J4`, `RM-K3`, `RM-K4`).

---

## 1b. Active Wave: `MM-W7` — OpenAPI/Session API, Storage Persistence, Design Gates, Denominators, Guardrails & Truth Matrices (`7 + 1`)

> **Baseline:** `main` (`3b27d9a` + board reconciliation).
> **Owner Rule (2026-11-28):** In 8-agent waves (7 build lanes + 1 final pass), **workers 1–7 do NOT run tests** — save all test runs and full verification (`typecheck`, `lint`, `node --test`, `check:file-length`, `build`) for the **8th/last agent** (Gemini 3.8 Flash).

| Lane | Roadmap IDs | Writable Files (strictly disjoint across all 7 lanes) | Must Avoid | Status |
|---|---|---|---|---|
| `MM-W7-01` | `RM-A9` + `RM-A11` OpenAPI | `lib/agent/openapi-schemas.ts`, `lib/agent/openapi.ts`, `lib/__tests__/agent-openapi-schemas.test.ts` | `lib/agent/dispatch.ts`, `lib/agent/handle.ts`, `BOARD.md` | `done` |
| `MM-W7-02` | `RM-A12` | `lib/storage-persist.ts`, `components/StoragePersistRow.tsx`, `lib/__tests__/storage-persist.test.ts` | `components/TuneScreen.tsx`, `components/AppShell.tsx`, `app/globals.css`, `BOARD.md` | `done` |
| `MM-W7-03` | `RM-C4` + `RM-D1` | `lib/agent/session.ts`, `app/api/v1/session/route.ts`, `lib/__tests__/agent-session-api.test.ts`, `lib/__tests__/daily-review-sync-api.test.ts` | `lib/agent/openapi.ts`, `lib/session-summary.ts`, `BOARD.md` | `done` |
| `MM-W7-04` | `RM-B1` gate + `RM-B6` gate + `RM-B3`/`N2`/`N3`/`N6` | `lib/__tests__/contrast.test.ts`, `lib/__tests__/canvas-primitives-audit.test.ts`, `docs/20-price-first-entry.md`, `docs/06-data-model-and-roadmap.md`, `docs/01-architecture-and-stack.md` | Production code (`app/**`, `components/**`, `lib/*.ts`), `BOARD.md` | `done` |
| `MM-W7-05` | `RM-B5` + `RM-F3` (Review) | `lib/format.ts`, `components/RunningStatsCard.tsx`, `components/PlaybookBinder.tsx`, `components/DrillScreen.tsx`, `components/DayReviewScreen.tsx`, `components/ReviewScreen.tsx`, `lib/__tests__/format-rate-and-review-keys.test.ts` | `components/FeedScreen.tsx`, `components/TodayScreen.tsx`, `BOARD.md` | `done` |
| `MM-W7-06` | `RM-H1` + `RM-H2` | `lib/challenges.ts`, `lib/account-guardrails.ts`, `components/AccountGuardrailsCard.tsx`, `components/ChallengeCard.tsx`, `lib/__tests__/challenges-and-guardrails.test.ts` | `components/TodayScreen.tsx`, `app/globals.css`, `BOARD.md` | `done` |
| `MM-W7-07` | `RM-E5` + `RM-G4` + `RM-J5` | `lib/__tests__/cross-surface-truth.test.ts`, `lib/__tests__/replay-isolation.test.ts`, `lib/strategy-lab/types.ts`, `lib/strategy-lab/runner.ts`, `lib/strategy-lab/results-view.ts`, `components/StrategyLabResults.tsx`, `lib/__tests__/strategy-lab-ambiguous-stop.test.ts` | `components/StrategyLabWorkspace.tsx`, `BOARD.md` | `done` |
| `MM-W7-08` | Integrator & 8th Verification Pass | Wire `StoragePersistRow` (`TuneScreen`/`AppShell`), `AccountGuardrailsCard` (`TodayScreen`), `/api/v1/session` in `openapi.ts` & guide, run full test/typecheck/lint/file-length/build gate once, update `BOARD.md`/`ROADMAP.md`/`NOTES.md` | Unscoped feature additions | `done (1953/1953 pass)` |

---

## 2. Lanes

| Lane | Job | Takes new items? | Merges? |
|---|---|---|---|
| **Planner / Integrator** | Keeps §1 ordered and sliced into items `≤ 400` lines, dispatches isolated `git worktree` waves (`boardinit.md`), wires shared UI shells, runs full gate, merges | Integration & hard fixes | Yes |
| **Workers** | Take assigned worktree lane (or top `ready` item), run targeted tests + `typecheck`, write handoff in `notes/handoffs/` | Yes, one slice at a time | Never directly to `main` in wave mode |
| **Owner (Chris)** | Product calls (`ROADMAP §5`, `DECISIONS.md`), Vercel env secrets (`CRON_SECRET`), real-phone sign-off | — | — |

---

## 3. Claim and lock rules

A claim is only real if it is **atomic**.

1. **Multi-lane `boardinit` wave mode (preferred):** The Planner assigns disjoint lanes in `§1b` and creates one isolated `git worktree` per worker (`git worktree add ../mogmine-w<N> -b wave6/lane-<N> <baseline>` with symlinked `node_modules`). Workers stay strictly inside their worktree and writable file list.
2. **Single-worker / autonomous pull mode:** Push an atomic claim ref before starting:
   ```bash
   git fetch origin
   git push origin origin/main:refs/heads/claim/<rm-id>   # fails atomically if already claimed
   ```
   Work on `feat/<rm-id>-<slug>`, open PR, and delete `claim/<rm-id>` on merge or handoff. A claim with no commits for 2 hours is stale and may be broken by the Planner.

---

## 4. Handoffs

- Every worker writes a new file: `notes/handoffs/<YYYY-MM-DD>-<lane-or-id>.md` (never edit `NOTES.md`, `BOARD.md`, or `ROADMAP.md` in a worker branch).
- Include: branch & commit SHA, exact files changed (with before/after line counts if touching a `> 450`-line file), exported signatures for the Integrator, exact commands run + real pass/fail output, and any out-of-lane findings.
- The Integrator folds merged handoffs into `NOTES.md` ("Current state" stays concise) and updates `ROADMAP.md` + `BOARD.md`.

---

## 5. Tactics (the scope guard)

1. **One slice per lane (`~250–450` changed lines)** and **`≤ 450` lines per production file** (`npm run check:file-length`).
2. **Apply `DS-01`–`DS-12` design nudges** (`ROADMAP.md §1`) to any UI file you touch: APCA-safe tokens, no bare percentages without `n` (`10/12`, `"early"` under 10), `tabular-nums`, true minus `−`, `≥ 44px` touch targets, no hardcoded gold hexes.
3. **Never run `npm ci` / `npm install`** unless `package-lock.json` changed; prefix heavy commands with `nice -n 10` and cap `node --test` with `--test-concurrency=2`.
4. **Update specs in the same wave** whenever behavior supersedes older prose so stale docs never reintroduce fixed defects.
5. **Before merging to `main`, answer:** What became more true? What became more fragile? Is this product behavior or scaffold? What was not verified on a real phone?

---

## 6. Archive (completed milestones & waves on `main` through `4b9b75e`)

- **Foundation & UI Phases 1–5 (`#1`–`#185b`, `MM-W1`, `MM-W2`):** Price-first entry (`docs/20`), frozen initial stop (`R-10`), open trades (`OD-38`), Trade Document & Canvas marks (`TD-1`–`TD-3`, `69ab1f7`, `1941d79`), partials model (`MM-W2-03`), `StopMovesEditor` (`MM-W2-05`), archived neighbours (`MM-W2-06`), Trade/Playbook/Day Cards (`CD-1`–`CD-4`), Drills (`CD-2a`–`2c`), Challenges (`R-09a`–`09d`), Session levels & planning sessions (`LV-1`–`2`, `PS-1`–`4`), local + Supabase persistence (`#173`–`#176`), magic-link auth (`#182`), Agent API v1 + keys + OpenAPI (`#185a`/`b`).
- **2026-11-24 / 2026-11-26 Convergence & UX Waves (Waves 1–5, through `3747928`):** Per-account fixed `$300` 1R + whole-micro `Math.ceil` sizing (`RS-1`–`RS-4`), Databento archive read path (`19452b8`), Agent API 4-field notes + write checks + `/vocabulary` + `/candles` + `/levels` + `/checks/trade`, 3-stage `TradeNotesPanel` extraction, Playbook Lab + Strategy Lab workspace & archive bridge, clean label-free chart zones (`W5-01`), Session VWAP ±1σ/±2σ bands (`W5-02`), `AccountMode` `replay` isolation & 2-tap setup (`W5-03`/`04`), real-only `Review` `Queue | Daily` split (`W5-05`), single-row 56px mobile header & `Today | Progress` cockpit (`W5-06`), Feed `Real | Replay | All` (`W5-07`), `Tools | Settings` hub (`W5-08`).
- **Archive & Design Charter Merges (`b88400b`, `e164930`, `4b9b75e`):** UX/UI Charter + Product/Agent-First Architecture Audit + initial `ROADMAP.md` (PR #295), Databento 90,840-bar `MES=F` 1m archive migrations & scripts (`RM-A1`, PR #282; #71 closed), and daily Vercel Cron Yahoo archive top-up (`RM-A2`, PR #296).

---

## 7. Owner design session — 2026-11-27 (added by Tappy at the owner's request; planner: fold into §0/§1 and delete this section)

### 7.1 Correction to §0 (stale as of tonight)

- The Vercel owner todo in §0.2 is **done**: `CRON_SECRET` was added to Vercel Production on 2026-11-27, and `SUPABASE_SERVICE_ROLE_KEY` was verified present (set 2026-11-22, all environments). PR #296 merged as `4b9b75e`; the daily archive top-up cron (`23:00 UTC`) is live. GPT does not need to chase this.

### 7.2 Owner decisions made 2026-11-27 (bake in, do not re-ask)

- **No hollow candles.** §1 row 9 (`RM-B2` hollow rising / filled falling) is **overruled as written**. `DS-02` (direction never by color alone) keeps its redundancy from `+`/`−` signs, ▲▼ arrows, and luminance separation. If another cue is proposed, it returns as an owner decision — no agent picks one.
- **`RM-E2` (chart zoom-out floor) — owner direction given.** In the owner's words: zooming out should keep shrinking the candles so more always fit, "an infinite shrink thing going on like TV"; today "they stay the same size and it stops." The current clamp (`MIN_BAR_SPACING_PX = 3`) is the defect. Requirement: candle width/spacing scales continuously with the visible range down to ~1px, TradingView-style. Move `RM-E2` out of owner-gated (§1a) into the design wave planning with this requirement as its spec; the implementation choice (drop the floor vs auto timeframe step) is the planner's, the behavior is not negotiable.
- **Still open** (already tracked): `DS-12` canvas `#07080c` keep-or-soften, and `RM-B1` `--text-primary` `#e6e8ec` confirmation (§1 row 8).

### 7.3 Design planning input (from the 2026-11-27 owner session)

- Scoreboard against the charter: `DS-01` is the only standard rated **failing** (muted/faint/axis/loss text at APCA Lc 35–50 vs ≥75 required) — `RM-B1` is correctly placed as the first design package. `DS-06` (agent provenance, `RM-K1`) is the only other **not met**.
- Audit sweep still owed, plan as one small package: `DS-03` denominator rule, `DS-09` keyboard parity beyond Trade Detail, `DS-10` disclosure depth per screen, `DS-05` Strategy Lab "hypothetical" labelling (`RM-J6`).
- Parked and endorsed as parked: `RM-K3` / `RM-K4` stay gated behind Blueprint convergence.

### 7.4 Tappy's design suggestions (advisory — owner/planner may strike any)

1. **Make `contrast.test.ts` merge-blocking in the Integrator gate**, not advisory. A standard without a gate decays within two waves.
2. **DS-02 acceptance without hollow candles:** a grayscale render check. Up and down candles must stay distinguishable with color removed (luminance difference alone). It is a visible check a simple agent can run on a screenshot — no taste judgment required.
3. **Scope the candle-zoom package to include hit-testing at thin widths.** At ~1px spacing, crosshair snapping and level hit-testing (`lib/level-hit-test.ts`) are what break first. Name that file in the package or the zoom fix will quietly degrade level selection.
4. **Provenance before intelligence.** `RM-K1` ("by agent" markers) should land before any insight-proposal work is even planned in detail; trust markings are cheap now and expensive to retrofit.
5. **Mark two charter items aspirational, not gating, for a single-user app:** regional candle color polarity (red-up conventions) and APCA checks beyond text tokens. Keep them in the charter as background; do not let them into wave scope.
6. **Protect `RM-C1` (Today "Next" card).** It is the screen the owner opens daily; if a design-hygiene wave needs to slip, slip hygiene, not the Today card.

### 7.5 Owner decisions (2026-11-28, Chris — via Tappy)

- **Data sources stand as-is:** Yahoo for current bars and the daily top-up; the existing Databento archive is the historical set for backtest/practice. No new source work implied by the Nov 27 coverage gap — the gap is Yahoo's (its 1m feed for 2026-11-27 starts at the 08:30 CT open; verified directly against Yahoo: 211 bars, none earlier).
- **Indicators and derived stats must not fail over a small missing window.** Compute over the bars that exist and degrade gracefully. Motivating case: trade-20261127-a (MES short, 04:15 CT entry) closed +3R with the full day session present, yet MFE/MAE came back empty because no bars cover the entry hour. A little window missing must not zero out the whole stat.
- **The top-up must not fail or discard a day over a partial window.** Write what Yahoo returns (2026-11-27: 211 bars from the open) and record the coverage as-is; a partial day is a successful top-up with a gap, not a failed run.

### 7.6 Breadcrumb — TradingView bar streamer (2026-11-28, Tappy, at Chris's word)

- Chris directed a second live bar source to cover the hours Yahoo drops: a Pine indicator in his own TradingView account (Premium, scooter2000) on the CME_MINI:MES1! 1-minute chart, named **"MogMine Bar Streamer"**. On every confirmed bar close it emits one JSON record via alert(): symbol, tickerid, bar open time (ms + ISO), OHLC, volume.
- Verified 2026-11-28: TV's 1m MES data covers the Nov 27 overnight window (00:00-08:30 CT) continuously — the exact window Yahoo served nothing for. Webhook URL notifications are available on his plan.
- Script source kept by Tappy at `~/workspace/mogmine-review/tv-bar-streamer.pine` (Tappy's VM). Indicator is being added to his chart/library today; **no alert created yet**.
- Open piece for the crew: a receiver endpoint (authenticated POST, secret in the URL or header) that accepts these bar records and upserts them into the candle archive alongside Yahoo bars, tagged source=tradingview. Until it exists, do not create the TV alert — there is nothing for it to post to.
- Fits §7.5: sources stay Yahoo (current) + Databento (history); TV is a forward-only gap-filler for live coverage, not a replacement.
