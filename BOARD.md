# BOARD.md — Work Order, Active 9-Bot Wave & Tactics

> The board says **what to do next and how agents share the work**. Long-range tracks and design standards (`DS-01`–`DS-12`) live in [ROADMAP.md](ROADMAP.md). Priorities and locked R rules live in [MOGMINE-BLUEPRINT.md](MOGMINE-BLUEPRINT.md). Settled decisions live in [DECISIONS.md](DECISIONS.md). Detailed specs live in `docs/`.
>
> **Only the planner / integrator edits this file.** Workers read it and never edit `BOARD.md`, `ROADMAP.md`, `NOTES.md`, `MOGMINE-BLUEPRINT.md`, `AGENTS.md`, or `DECISIONS.md` in a feature branch.

---

> **ACTIVE WAVE — `MM-W14` Pre-trial acceptance.** Lead: Claude (execution model). Baseline: `main` @ `edf6d0c`. Branch `wave/mm-w14-integration`. Read [docs/35](docs/35-w14-pre-trial-acceptance.md). Small wave: chart truth, attachment lifecycle, memory verification, clocks. **Do not merge until the owner applies the W13 migration.** After acceptance the owner starts using the app; further analytical work follows real questions (first study: structural stop placement).

## W14. Four-lane acceptance wave

Workers run in isolated worktrees (`../mogmine-w14-<lane>`, branch `wave14/<lane>`), max 3 at once. Each runs only its focused test (`nice -n 15`, `--test-concurrency=1`) and typecheck, commits, and writes `notes/handoffs/<date>-w14-<lane>.md`. No lint, build, full suite, migrations or live data.

| Lane | Package | Writable files | Acceptance | Status |
|---|---|---|---|---|
| `MM-W14-C1` | `RM-X3`/`X4`/`X7` chart truth | `lib/chart-svg/{pipeline,resolve,indicators,manifest,seal,trade,request}.ts`, `lib/agent/openapi-charts.ts`, `lib/__tests__/chart-svg-w14-truth.test.ts` | Practice scope inherited and conflicts rejected; symbol mismatch rejected; levels resolve at entry; EMA seed + warm-up provenance reproducible. | `ready` |
| `MM-W14-C2` | `RM-X3`/`X4` render + PNG | `lib/chart-svg/{render,layers,theme,telemetry,handler,marks-svg,rasterize}.ts`, `app/api/v1/charts/render/route.ts`, `lib/__tests__/chart-svg-w14-render.test.ts` | Fills, partial exits, stop moves; truth styling; real PNG with text. | `after C1/A/M slot` |
| `MM-W14-A` | `RM-P7`/`P12` attachments | attachment storage/routes/client/components, journal timeline card, backup, unapplied W13 migration (amend in place) | One relationship; pending/ready upload; delete; timeline thumbnails; backup reports missing objects. | `ready` |
| `MM-W14-M` | `RM-P8`/`P9`/`P13`/`P14` memory + clocks | `lib/memory.ts`, `lib/agent/{learning-writes,memory-verification,briefing,house-rules}.ts`, `lib/{state-snapshot,activity-time,development-progress}.ts` | Server-verified procedures/observations; two clocks labelled; briefing = Development progress. | `ready` |
| `MM-W14-INT` | Integration | `lib/agent/openapi.ts`, `components/DevGallery.tsx`, e2e learning-loop test, docs, full gate, PR (no merge) | Gate green; gallery covers new pages and charts; PR open. | after lanes |

**Frozen interface (committed in the baseline):** `lib/chart-svg/document.ts` (`levels_at`, `truth`) and `ChartRenderManifest.warmup`/`levels`. Lanes do not edit `document.ts`.

---

> **Archived:** `MM-W11-PC` Product Convergence (lanes `#318`–`#322`) merged in W11; W12 and W13 followed.


**Identity lane outside code:** verify the personal journal and agent sandbox read-only. Record exact IDs/emails and deployment/migration truth without merging datasets. Record transfers or key changes only after an owner decision.

---

> **Active Architectural Intervention (2026-11-29 — `docs/30` & `OD-57`): Three Working Environments, Account Classification & Read/Write Separation Come First.**
> Account selection is **not** merely a header data filter: MogMine operates across **three persistent working environments (`trading | practice | lab`)** connected by shared **Playbooks** and market-data infrastructure. Read [docs/30-account-scope.md](docs/30-account-scope.md) §1–§6 before touching any account, view, session, or Playbook file.
> - **Never** infer where new trades/plans write from a multi-account read filter (`viewByWorkspace` ≠ `writeAccountByWorkspace`).
> - **Never** blend `trading`, `practice`, and `lab` hypothetical totals (`DS-05`).
> - **Never** call `isReplayAccount` / `isPracticeAccount` inside ad-hoc screen `.filter(` — route read scoping through `lib/account-view.ts`.

> **2026-11-30 — Wave MM-W10 integrated** (B1–B7, B9 merged and wired; B8 not started). Workspace shell and landing,
> `/practice`, pass-linked trades/plans/reviews, `practice_sessions` + `lab_projects` collections with sync and backup,
> agent `created_by` stamp and acknowledgement, API account-classification checks. Practice/Lab migration applied 2026-11-30 (`20261130051555`). Details: [notes/handoffs/2026-11-30-w10-integration.md](notes/handoffs/2026-11-30-w10-integration.md).

## 0. Current Baseline & Ops Context (2026-11-29)

1. **Completed on `main` / current branch (`c2a607b`):**
   - Waves `MM-W6` (`1cb660d`, `d473e43`, `3b27d9a`), `MM-W7` (`d071b97`), `MM-W8` (`2edd1ae`), `MM-W9` (`1c10979`, `2,011/2,011` tests green), Daily Review full-indicator charts (`dd2a98f`), initial `account-view.ts` header filter (`5b0fed2`), and the revised Three-Workspace & Account-Scope spec (`docs/30-account-scope.md`, `OD-57`).
   - Vercel `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` are live (`D-015`). `mogmine_agent_write_safety` and `add_tradingview_market_source` are applied on `showmob-dev`.
2. **External ops items still queued (non-blocking for `MM-W10`):**
   - One-click SQL execution of `20261130051600_retire_legacy_bars_table.sql` on `showmob-dev` (`20261130051555_mogmine_practice_and_lab_containers` was applied 2026-11-30).
   - Set `TRADINGVIEW_WEBHOOK_SECRET` in Vercel before enabling the `"MogMine Bar Streamer"` TradingView alert.
3. **Hard guardrails enforced by CI tests:**
   - **No hollow candles (`D-013`)** and **continuous ~1px zoom (`D-014`)** are locked owner decisions — never revert them.
   - `lib/__tests__/auth.test.ts` enforces a strict file allowlist for `SUPABASE_SERVICE_ROLE_KEY` and `createClient(`.
   - `npm run check:file-length` enforces **`≤ 450` lines** on production files (`11` grandfathered files currently over 450; watch tight near-ceiling files: `DayReviewScreen.tsx` 447, `lib/agent/session.ts` 447, `lib/agent/openapi.ts` 444, `AddTradeSheet.tsx` 442, `lib/selectors.ts` 428, `TodayScreen.tsx` 413, `StrategyLabWorkspace.tsx` 397 — extract sub-modules rather than pushing any of these past 450!).

---

## 1. Up next (ordered by `MOGMINE-BLUEPRINT.md §3.6` & `ROADMAP.md` Track W)

| # | Roadmap / Pkg | Item | Spec | Size | Wave | Status |
|---|---|---|---|---|---|---|
| 1 | `RM-W2a` + `W3a` + `W4a` (`AS-2`–`4` core) | Account classification model (`environment` × `purpose` × `simulated_rules_kind` × campaign targets × `lifecycle`), 3-pointer `workspace-state.ts`, and `primaryViewAccount()` cross-environment fallback fix | [docs/30 §3, §6](docs/30-account-scope.md) | M | W10-B1 | `ready` |
| 2 | `RM-W1` (`AS-1`) | Stop silent mixing across `mood.ts`, `drills.ts`, `day-card.ts`, `day-sheet.ts` + split `{ trading, practice }` `RunningStatsCard` (`lib/split-stats.ts`) | [docs/30 §2, §5](docs/30-account-scope.md), DS-05 | M | W10-B2 | `ready` |
| 3 | `RM-W2b` + `W4b` (`AS-2`, `AS-4` UI) | Grouped Account Directory (`Trading`, `Practice` campaigns with `34/100 reps` & `Practice · Eval` badges, `Archived`), `"Practice"` wording, and explicit `<WriteAccountBanner />` in `AddTradeSheet` | [docs/30 §3.1–3.2](docs/30-account-scope.md) | M | W10-B3 | `ready` |
| 4 | `RM-W3b` + `W6a` (`AS-3`, `AS-6` nav) | `<WorkspaceSwitcher />` (`Trading \| Practice \| Lab`), workspace-aware `AccountViewPicker` (read vs write clarity), and quiet `<AgentActivityBanner />` | [docs/30 §1, §3.3](docs/30-account-scope.md), DS-08 | M | W10-B4 | `ready` |
| 5 | `RM-W5` (`AS-5`) | Practice campaigns & resumable historical `PracticeSession`s (dual clock: `Actual time` vs `Practice time`, multiple passes per market date, `<PracticeWorkspaceHome />`, additive SQL migration) | [docs/30 §3.4](docs/30-account-scope.md), AGENTS §6.5 | M | W10-B5 | `ready` |
| 6 | `RM-W6b` (`AS-6`, `D6`) | Session-scoped `PlanningSession` (`lib/plans.ts`) & `DailyReview` (`lib/daily-review.ts`), `<DayReviewScopeBar />`, `PastSessionReviews` scope fix, and `<TodayAccountGroups />` | [docs/30 §3.3–3.4, §4 D6](docs/30-account-scope.md) | M | W10-B6 | `ready` |
| 7 | `RM-W7` (`AS-7`, `D7`) | Persistent Strategy Lab `ResearchProject` containers (`projects.ts`, `projects-store.ts`, `<StrategyLabProjectBar />`, `StrategyLabWorkspace` resume) | [docs/30 §3.5, §4 D7](docs/30-account-scope.md), DS-05 | M | W10-B7 | `ready` |
| 8 | `RM-W8` (`AS-8`, `D4`) | Three-tier Playbook evidence (`Lab` edge · `Practice` execution · `Trading` pressure side-by-side) + stop `playbook-card.ts` silent mixing | [docs/30 §3.5, §4 D4](docs/30-account-scope.md), DS-03, DS-05 | M | W10-B8 | `ready` |
| 9 | `RM-W9` + `W10` (`AS-9`, `AS-10`) | Workspace/`account_ids`/`practice_session_id`-aware `/api/v1` (`session`, `review-queue`, OpenAPI, house rules) + cross-workspace isolation & source-scan regression suite | [docs/30 §4 D8, §5](docs/30-account-scope.md) | M | W10-B9 | `ready` |
| 10 | `RM-E4` + `RM-J1` | Integer-cent `commission_cents` on trades & Strategy Lab runs (Gross R vs Net R) | [ROADMAP §4E, §4J](ROADMAP.md#track-e-trade-detail-chart-and-financial-truth) | M | W11 | `blocked (owner per-side rate)` |
| 11 | `RM-E1` + `E3` + `L1` + `M1`–`M3` | Real-phone verification of Blueprint §6 11-step E2E walk, performance budgets & dark-room APCA check | [MOGMINE-BLUEPRINT §6](MOGMINE-BLUEPRINT.md#6-end-to-end-acceptance-scenario-0-of-11-verified) | M | W11 | `blocked (owner real phone)` |

### 1a. Owner-gated / blocked items (do NOT pick up without owner decision)

| Roadmap / Issue | Item | Blocked on |
|---|---|---|
| `RM-A5` | Backfill Jan 25 – Aug 24 2026 Databento 1m Parquet bars | Owner upload from conversion machine |
| `RM-A6` / `#65` | CME holiday & early-close session calendar (`closed` vs `missing`) | Owner (`OD-35`) |
| `RM-A13` | Cross-device delete vs. edit conflict policy (keep re-create vs `deleted_at` tombstones) | Owner (`ROADMAP §5`) |
| `RM-D3` | Blind review experiment on trades > 7 days old | Owner experiment (`BET-03`, `OD-25`) |
| `RM-D4` | Review tab badge: number vs dot | Owner (`ROADMAP §5`) |
| `RM-F2` | Nav display labels `Feed → Journal` and `Tune → Tools` outside WorkspaceSwitcher | Owner (`ROADMAP §5`) |
| `RM-G1`–`G3` | Drill ground truth decoupled from `r` + false-take/false-pass + live transfer metric | Owner label rule (`ROADMAP §5`) |
| `RM-E4` + `RM-J1` | Per-contract default commission rates | Owner (`ROADMAP §5`) |
| `DC-3`–`DC-7` | Discretionary call sheet UI, chart pins, grading, score | Owner (`OD-52`) |
| `OD-55` | `5m` fallback for Yahoo `1m` Globex gaps in session levels | Owner (`OD-55`) |
| `RM-M1` / `#22`, `RM-M2` | Real-phone performance budgets & dark-room APCA check | Owner real phone |

**Never take:** owner-question issues (`#5`–`#9`, `#23`, `#24`, `#39`), parked broker work (`#43`, `D-009`), `#70`, `#123`, or parked roadmap items (`RM-A3`, `RM-A10`, `RM-I2`, `RM-J4`, `RM-K3`, `RM-K4`).

---

## 1b. Active Wave Ready to Dispatch: `MM-W10` — Three Workspaces, Account Scope, Practice Campaigns & 3-Tier Playbook Evidence (`9 Flash Bots + Master Integrator`)

> **Baseline:** Clean commit on `main` incorporating `c2a607b` + these `docs/30`, `DECISIONS.md`, `MOGMINE-BLUEPRINT.md`, `ROADMAP.md`, `AGENTS.md`, and `BOARD.md` updates.
> **Swarm Topology:** **9 isolated `gemini-3.8-flash` (`Model: "flash"`) worker subagents** in `workspace: "share"` git worktrees (`wave10/bot-1`..`wave10/bot-9`), followed by **Master Coordinator Integration & Full Gate (`MM-W10-INT`)**.
> **Resource & Verification Rule (`AGENTS.md §6b` + Owner Rule):**
> - Workers **never** run `npm install`, `npm run lint`, `npm run build`, or full `npm test`.
> - Each Flash bot runs **at most** its single targeted test (`nice -n 10 node --test --test-concurrency=2 lib/__tests__/<own-test>.test.ts`) + `nice -n 10 npm run check:file-length` (and `nice -n 10 npm run typecheck` if touching shared types), then commits on its worktree branch and writes `notes/handoffs/2026-11-29-MM-W10-0<N>.md`.
> - **Compile-Safe Parallelism (`docs/30 §6`):** Lanes 2–9 accept structural object parameters (`{ id: string; mode?: string; environment?: "trading" | "practice" }`, optional `practice_session_id?: string | null`) matching the frozen contracts in `docs/30-account-scope.md §6` so all 9 bots build and pass independently in parallel!

| Bot | Packages | Branch | Writable Files (100% disjoint across all 9 bots) | Must Avoid | Budget | Status |
|---|---|---|---|---|---|---|
| **`MM-W10-01`** | `AS-2a`, `AS-3a`, `AS-4a` (`RM-W2`–`W4` core) | `wave10/bot-1-workspace-core` | `lib/accounts.ts`, `lib/workspace-state.ts`, `lib/account-view.ts`, `lib/prefs-sanitize.ts`, `lib/__tests__/workspace-and-accounts-model.test.ts` | `components/**`, `lib/selectors.ts`, `BOARD.md` | ~380 lines | `ready` |
| **`MM-W10-02`** | `AS-1`, `AS-2b` (`RM-W1`) | `wave10/bot-2-silent-mixing-stats` | `lib/split-stats.ts`, `lib/selectors.ts`, `lib/mood.ts`, `lib/drills.ts`, `lib/day-card.ts`, `lib/day-sheet.ts`, `components/RunningStatsCard.tsx`, `lib/__tests__/silent-mixing-guard.test.ts` | `lib/accounts.ts`, `lib/account-view.ts`, `lib/playbook-*.ts`, `components/TodayScreen.tsx`, `BOARD.md` | ~360 lines | `ready` |
| **`MM-W10-03`** | `AS-2c`, `AS-4b` (`RM-W2`, `W4` UI) | `wave10/bot-3-directory-write-guard` | `components/AccountSheet.tsx`, `components/AccountsSection.tsx`, `components/AccountCard.tsx`, `components/TradeRow.tsx`, `components/WriteAccountBanner.tsx`, `components/AddTradeSheet.tsx`, `lib/__tests__/account-directory-and-write-guard.test.ts` | `components/AppShell.tsx`, `components/AccountViewPicker.tsx`, `components/TodayScreen.tsx`, `BOARD.md` | ~400 lines | `ready` |
| **`MM-W10-04`** | `AS-3b`, `AS-6a` (`RM-W3`, `W6` nav) | `wave10/bot-4-workspace-switcher-banner` | `components/WorkspaceSwitcher.tsx`, `components/AccountViewPicker.tsx`, `lib/agent-activity-notice.ts`, `components/AgentActivityBanner.tsx`, `lib/__tests__/workspace-nav-and-activity.test.ts` | `components/AppShell.tsx`, `components/TodayScreen.tsx`, `app/globals.css`, `BOARD.md` | ~360 lines | `ready` |
| **`MM-W10-05`** | `AS-5` (`RM-W5`) | `wave10/bot-5-practice-campaigns` | `lib/practice-sessions.ts`, `lib/practice-sessions-store.ts`, `components/PracticeWorkspaceHome.tsx`, `supabase/migrations/20261130051555_mogmine_practice_and_lab_containers.sql`, `lib/__tests__/practice-sessions.test.ts` | `components/TodayScreen.tsx`, `lib/persistence/**`, `BOARD.md` | ~420 lines | `ready` |
| **`MM-W10-06`** | `AS-6b`, `D6` (`RM-W6`) | `wave10/bot-6-session-plans-reviews` | `lib/plans.ts`, `lib/daily-review.ts`, `components/DayReviewScopeBar.tsx`, `components/DayReviewScreen.tsx`, `components/PastSessionReviews.tsx`, `components/TodayAccountGroups.tsx`, `lib/__tests__/session-scoped-plans-and-reviews.test.ts` | `components/TodayScreen.tsx`, `lib/selectors.ts`, `BOARD.md` | ~380 lines | `ready` |
| **`MM-W10-07`** | `AS-7` (`RM-W7`) | `wave10/bot-7-lab-projects` | `lib/strategy-lab/projects.ts`, `lib/strategy-lab/projects-store.ts`, `components/StrategyLabProjectBar.tsx`, `components/StrategyLabWorkspace.tsx`, `lib/__tests__/strategy-lab-projects.test.ts` | `lib/playbook-*.ts`, `components/AppShell.tsx`, `BOARD.md` | ~380 lines | `ready` |
| **`MM-W10-08`** | `AS-8` (`RM-W8`) | `wave10/bot-8-playbook-evidence` | `lib/playbook-evidence.ts`, `lib/playbook-binder.ts`, `lib/playbook-card.ts`, `lib/playbook-lab.ts`, `components/PlaybookEvidenceStrip.tsx`, `components/PlaybookBinder.tsx`, `lib/__tests__/playbook-three-tier-evidence.test.ts` | `lib/selectors.ts`, `lib/accounts.ts`, `lib/strategy-lab/**`, `BOARD.md` | ~400 lines | `ready` |
| **`MM-W10-09`** | `AS-9`, `AS-10` (`RM-W9`, `W10`) | `wave10/bot-9-agent-api-and-scope-suite` | `lib/agent/account-scope-params.ts`, `lib/agent/session.ts`, `app/api/v1/review-queue/route.ts`, `lib/agent/openapi-schemas.ts`, `lib/agent/openapi.ts`, `lib/agent/house-rules.ts`, `lib/__tests__/workspace-and-account-scope.test.ts` | `components/**`, `lib/accounts.ts`, `lib/account-view.ts`, `BOARD.md` | ~410 lines | `ready` |
| **`MM-W10-INT`** | Master Integrator | `main` | Merge `bot-1`..`bot-9` (`B1 → B2 → B5 → B6 → B7 → B8 → B3 → B4 → B9`), wire `AppShell.tsx`, `TodayScreen.tsx`, `lib/persistence/{contract,registry,local-adapter,supabase-adapter}.ts`, `app/globals.css`, run full gate (`typecheck`, `lint`, `node --test`, `check:file-length`, `build`), fold handoffs into `NOTES.md` | Unapproved feature additions | Integration & gate | `ready (after B1–B9)` |

### Wave `MM-W10` Detailed Bot Specifications

#### `MM-W10-01` · Workspace State, Account Classification & Read/Write Separation (`AS-2a` + `AS-3a` + `AS-4a`)
- **Writable:** `lib/accounts.ts`, `lib/workspace-state.ts`, `lib/account-view.ts`, `lib/prefs-sanitize.ts`, `lib/__tests__/workspace-and-accounts-model.test.ts`
- **Deliverables:**
  1. In `lib/accounts.ts` (keep `≤ 400` lines): implement `AccountEnvironment`, `AccountPurpose`, `SimulatedRulesKind`, `AccountLifecycle`, optional fields on `TradingAccount` (`environment`, `purpose`, `simulated_rules_kind`, `playbook_ids`, `target_reps`, `target_sessions`, `lifecycle`), and pure helpers `accountEnvironment`, `accountPurpose`, `isPracticeAccount`, `accountClassificationBadges` (syncing `environment === "practice"` ↔ `mode === "replay"` and `lifecycle === "archived"` ↔ `archived === true` so every legacy caller/row stays valid).
  2. In `lib/account-view.ts`: add `"practice"` preset to `AccountView`; add `splitTradesByEnvironment(trades, accounts) -> { trading, practice, unassigned }`; add `resolveAccountViewDetailed(view, accounts)` surfacing `{ kind, ids, droppedIds, allCleared }` instead of silently hiding vanished selections; **fix `primaryViewAccount()`** so `"real"` never falls back to a practice account (`live.length ? live : []`) and `"practice"` never falls back to a trading account.
  3. Create `lib/workspace-state.ts`: `WorkspaceId = "trading" | "practice" | "lab"`, `WorkspaceViews`, `WorkspaceWriteTargets`, `WorkspaceResumeState`, `resolveLandingDecision({ hasPriorLaunch, resume, accounts, explicitToday })` (implementing all 8 rows of `docs/30 §3.3`), and `resolveActiveWriteAccount(workspace, writeTargets, accounts)` (never falling back across `trading ↔ practice`, returning `null` when archived/unset so UI prompts explicitly).
  4. Extend `lib/prefs-sanitize.ts` with `activeWorkspace`, `viewByWorkspace`, `writeAccountByWorkspace`, and `workspaceResume` (preserving `accountView` in sync with `viewByWorkspace[activeWorkspace]` for backward compatibility).

#### `MM-W10-02` · Stop Silent Mixing & Split `{ trading, practice }` Stats (`AS-1` + `AS-2b`)
- **Writable:** `lib/split-stats.ts`, `lib/selectors.ts`, `lib/mood.ts`, `lib/drills.ts`, `lib/day-card.ts`, `lib/day-sheet.ts`, `components/RunningStatsCard.tsx`, `lib/__tests__/silent-mixing-guard.test.ts`
- **Deliverables:**
  1. Create `lib/split-stats.ts` (keeping `lib/selectors.ts < 430` lines): `computeScopedRunningStats(trades, accounts, view, opts)` returning `{ mode: "trading" | "practice" | "split", trading: RunningStats | null, practice: RunningStats | null }` — never blending trading and practice into one total (`DS-05`).
  2. Update `RunningStatsCard.tsx` to follow `prefs.accountView`: inspecting a Practice account shows its stats (`DS-03` denominators enforced); inspecting `"all"` or a mixed `[realId, practiceId]` view renders separate `Trading` and `Practice` stat bands.
  3. Stop silent practice mixing in `lib/mood.ts` (filter trade-linked mood records through `filterToAccountView` when `accounts`/`view` provided, defaulting to `"real"` when `accounts` passed), `lib/drills.ts` (optional `view` + `accounts` in deck builders, defaulting to `"real"` when `accounts` passed), `lib/day-card.ts` (keep line count `≤ 507`), and `lib/day-sheet.ts`.

#### `MM-W10-03` · Account Directory, `"Practice"` Badges & Explicit Write Guard (`AS-2c` + `AS-4b`)
- **Writable:** `components/AccountSheet.tsx`, `components/AccountsSection.tsx`, `components/AccountCard.tsx`, `components/TradeRow.tsx`, `components/WriteAccountBanner.tsx`, `components/AddTradeSheet.tsx`, `lib/__tests__/account-directory-and-write-guard.test.ts`
- **Deliverables:**
  1. Update `AccountSheet.tsx` & `AccountCard.tsx`: choose Environment (`Trading` vs `Practice`), Purpose (`Eval`, `Funded`, `Personal`, `Sim`, `Practice`), optional Simulated Evaluation Rules on Practice accounts (`Practice · Eval`), Playbook associations, Campaign target (`target_reps` / `target_sessions`), and Lifecycle; replace user-facing `"Replay"` / `"Pretend"` labels with `"Practice"` (keeping stored `mode: "replay"`).
  2. Upgrade `AccountsSection.tsx` into the **Account Directory**: separate **Trading accounts** section, **Practice accounts / campaigns** section (showing `X/Y repetitions` or `N sessions` + badges), and collapsible **Archived & completed accounts**.
  3. Update `TradeRow.tsx` badge copy from `REPLAY` to `PRACTICE` (`PRACTICE · EVAL` when applicable).
  4. Extract `<WriteAccountBanner />` and wire into `AddTradeSheet.tsx` (dropping `AddTradeSheet.tsx` **below 435 lines**!): `AddTradeSheet` reads explicit `writeAccountByWorkspace` (when available on `prefs`, falling back safely only within the same environment, **never** inferring from a multi-account read filter and **never** letting a Trading entry write to a Practice account).

#### `MM-W10-04` · `<WorkspaceSwitcher />`, Scoped View Picker & Quiet Agent Activity Banner (`AS-3b` + `AS-6a`)
- **Writable:** `components/WorkspaceSwitcher.tsx`, `components/AccountViewPicker.tsx`, `lib/agent-activity-notice.ts`, `components/AgentActivityBanner.tsx`, `lib/__tests__/workspace-nav-and-activity.test.ts`
- **Deliverables:**
  1. Build `<WorkspaceSwitcher />` (`44px` touch targets, keyboard accessible): compact `Trading | Practice | Lab` switcher plus helper `workspaceNavItems(workspace)` (`Today` in Trading vs `Session` in Practice).
  2. Upgrade `AccountViewPicker.tsx`: scope choices to the current workspace (`All trading accounts` in Trading; `All practice campaigns` in Practice; explicit multi-account combine), show a separate `"Recording new trades to: …"` selector so read view and write account are unmistakably distinct, and display a clear notice if an archived selection was cleared.
  3. Build pure `lib/agent-activity-notice.ts` + `<AgentActivityBanner />`: detects unseen agent-written trades (`written_by?.actor === "agent"`) grouped by account (`"2 new trades in Eval 50K — #02 · Recorded by your agent · [View]"`). Clicking `[View]` switches only on explicit user click; background arrivals never switch workspace or `writeAccountByWorkspace`.

#### `MM-W10-05` · Practice Campaigns & Resumable Historical `PracticeSession`s (`AS-5`)
- **Writable:** `lib/practice-sessions.ts`, `lib/practice-sessions-store.ts`, `components/PracticeWorkspaceHome.tsx`, `supabase/migrations/20261130051555_mogmine_practice_and_lab_containers.sql`, `lib/__tests__/practice-sessions.test.ts`
- **Deliverables:**
  1. Build `lib/practice-sessions.ts`: `PracticeSession` type & sanitizer (`id`, `user_id`, `account_id`, `title`, `market_date` Practice date, `cursor_time` simulated stop point, `playbook_id`, `playbook_version`, `plan_id`, `trade_ids[]`, `call_ids[]`, `review_id`, `lesson`, `status: "active" | "paused" | "completed" | "archived"`, wall-clock `started_at`, `updated_at`, `completed_at`), supporting multiple distinct sessions on the same `market_date`, plus `computeCampaignSummary(account, sessions, trades, rOpts)` (`reps`, `targetReps`, `resultR`, `processFollowed`, `processTotal`).
  2. Build `lib/practice-sessions-store.ts` (`mogmine-practice-sessions-v1`, `hydratePracticeSessions`, `usePracticeSessionsStore`, CRUD + backup helpers).
  3. Build `<PracticeWorkspaceHome />` (`390×844` mobile & desktop, APCA/DS-03 compliant): Active Practice Campaign header, dual-clock pill (`Historical session · Oct 14, 2026` + wall-clock badge), `Reps`, `Result (+R)`, `Process (X/Y)`, campaign target bar (`34 of 100 target repetitions`), `Current focus`, primary **`Resume practice session`** CTA, `+ New historical session` (including re-running Oct 14 with a new strategy), and campaign directory fallback when archived/none active.
  4. Write additive SQL migration `20261130051555_mogmine_practice_and_lab_containers.sql` creating `public.mogmine_practice_sessions` and `public.mogmine_lab_projects` (`(user_id, id)` PK, `record jsonb`, RLS enabled, `revoke all from anon`, `(select auth.uid())` + `mogmine_is_allowed()` policy, updated `mogmine_replace_rows` allowlist).

#### `MM-W10-06` · Session-Scoped Plans/Reviews & Multi-Account `Today` Grouping (`AS-6b` + `D6`)
- **Writable:** `lib/plans.ts`, `lib/daily-review.ts`, `components/DayReviewScopeBar.tsx`, `components/DayReviewScreen.tsx`, `components/PastSessionReviews.tsx`, `components/TodayAccountGroups.tsx`, `lib/__tests__/session-scoped-plans-and-reviews.test.ts`
- **Deliverables:**
  1. Add optional `account_id?: string | null` and `practice_session_id?: string | null` to `PlanningSession` (`lib/plans.ts`) and `practice_session_id?: string | null` to `DailyReview` (`lib/daily-review.ts`, updating scope uniqueness key to `(session_date, account_id, practice_session_id)`).
  2. Fix `scopedTrades` in `lib/daily-review.ts` and `PastSessionReviews.tsx` so whole-day Trading reviews exclude Practice trades via `filterToAccountView` (`RM-D2`), while Practice session reviews bind strictly to their `practice_session_id` / `account_id`.
  3. Extract `<DayReviewScopeBar />` from `DayReviewScreen.tsx` so `DayReviewScreen.tsx` drops **from 447 to ≤ 410 lines** while supporting account-view and practice-session review headers.
  4. Build `<TodayAccountGroups />`: renders Today's trades cleanly grouped by account header when ≥ 2 Trading accounts have activity on `viewedDate` (flat list when 1 account).

#### `MM-W10-07` · Persistent Strategy Lab `ResearchProject` Containers (`AS-7`)
- **Writable:** `lib/strategy-lab/projects.ts`, `lib/strategy-lab/projects-store.ts`, `components/StrategyLabProjectBar.tsx`, `components/StrategyLabWorkspace.tsx`, `lib/__tests__/strategy-lab-projects.test.ts`
- **Deliverables:**
  1. Build `lib/strategy-lab/projects.ts` & `projects-store.ts` (`mogmine-lab-projects-v1`): `ResearchProject` (`id`, `user_id`, `name`, `playbook_id`, `playbook_version`, `r_basis_account_id`, `r_size_cents`, `recipe_ids[]`, `pinned_run_ids[]`, `discovery_dates`, `validation_dates`, `hypothesis`, `conclusion`, `status: "exploring" | "frozen" | "validated" | "rejected" | "archived"`, `updated_at`).
  2. Build `<StrategyLabProjectBar />` (create/switch/archive research project, link playbook, show status & unmistakable `"Hypothetical"` badge per `DS-05`).
  3. Integrate into `StrategyLabWorkspace.tsx` (keeping `StrategyLabWorkspace.tsx ≤ 440` lines!) so active project, recipe, holdout split, and tab persist to `workspaceResume.lab` and restore on reopen.

#### `MM-W10-08` · Three-Tier Playbook Evidence (`Strategy Lab | Practice | Trading`, `AS-8`)
- **Writable:** `lib/playbook-evidence.ts`, `lib/playbook-binder.ts`, `lib/playbook-card.ts`, `lib/playbook-lab.ts`, `components/PlaybookEvidenceStrip.tsx`, `components/PlaybookBinder.tsx`, `lib/__tests__/playbook-three-tier-evidence.test.ts`
- **Deliverables:**
  1. Build pure `lib/playbook-evidence.ts`: `buildPlaybookEvidence(playbookId, { trades, accounts, labRuns, rOpts })` returning three strictly unblended tiers (`DS-05`, `DS-03` denominators + `"early"` under `n = 10`):
     - `lab`: *"Edge?"* (`runs`, `matches`, `sessions`, `avgNetR`, `validatedCount`)
     - `practice`: *"Consistent execution?"* (`reps`, `campaigns`, `rulesFollowed` `num/den`, `avgResultR`)
     - `trading`: *"Held under live pressure?"* (`trades`, `accounts`, `rulesFollowed` `num/den`, `avgResultR`)
  2. Fix `lib/playbook-card.ts` (pinned-example picker & drill take/pass) and `lib/playbook-binder.ts` / `lib/playbook-lab.ts` to route through `filterToAccountView` with zero silent practice mixing.
  3. Build `<PlaybookEvidenceStrip />` and mount inside `PlaybookBinder.tsx`.

#### `MM-W10-09` · Workspace/Session-Aware Agent API & Isolation Regression Suite (`AS-9` + `AS-10`)
- **Writable:** `lib/agent/account-scope-params.ts`, `lib/agent/session.ts`, `app/api/v1/review-queue/route.ts`, `lib/agent/openapi-schemas.ts`, `lib/agent/openapi.ts`, `lib/agent/house-rules.ts`, `lib/__tests__/workspace-and-account-scope.test.ts`
- **Deliverables:**
  1. Create `lib/agent/account-scope-params.ts`: parse `account_ids` (comma-separated or repeated), `workspace` (`trading | practice`), `practice_session_id`, and deprecated `include_replay` into canonical `AccountView` + session filter.
  2. Refactor `lib/agent/session.ts` (extracting query parsing so `session.ts` drops **from 447 to ≤ 425 lines**) and `app/api/v1/review-queue/route.ts` to support multi-account `account_ids`, `workspace`, and `practice_session_id` (returning split `{ trading, practice }` summaries when mixed, and keeping `include_replay` working for backward compatibility).
  3. Document in `lib/agent/openapi-schemas.ts`, `lib/agent/openapi.ts` (keep `≤ 448` lines!), and `lib/agent/house-rules.ts` (adding explicit rule: agent reads/writes never change the human's active workspace or write destination).
  4. Build `lib/__tests__/workspace-and-account-scope.test.ts` (`AS-10`): multi-account/practice-session/lab-project fixture verifying cross-surface agreement, write-destination safety, backward-compatible `include_replay`, and a **source-scan assertion** verifying `isReplayAccount` / `isPracticeAccount` never appear inside `.filter(` outside allowlisted scope/classification modules (`lib/account-view.ts`, `lib/accounts.ts`, `components/AccountViewPicker.tsx`, `components/AccountsSection.tsx`).

---

## 2. Lanes

| Lane | Job | Takes new items? | Merges? |
|---|---|---|---|
| **Master Planner / Integrator** | Slices waves (`≤ 450` lines/file), freezes cross-lane contracts (`docs/30 §6`), merges worktrees, wires shared shells (`AppShell`, `TodayScreen`, `persistence/*`), runs the single full verification gate | Integration & hard fixes | Yes |
| **Flash Worker Bots (`1`–`9`)** | Build assigned isolated worktree slice, run targeted test + `check:file-length`, commit & write `notes/handoffs/` | Assigned lane only | Never directly to `main` |
| **Owner (Chris)** | Product calls (`ROADMAP §5`, `DECISIONS.md`), real-phone sign-off | — | — |

---

## 3. Claim and lock rules

1. **Multi-lane `boardinit` / subagent wave mode:** Each worker runs in its own isolated `workspace: "share"` git worktree on `wave10/bot-<N>` and edits **only** its listed Writable Files.
2. **Single-worker pull mode:** Push atomic `git push origin origin/main:refs/heads/claim/<id>` before starting; delete on merge/handoff.

---

## 4. Handoffs

- Write `notes/handoffs/<YYYY-MM-DD>-MM-W10-0<N>.md` (~250 words max): commit SHA, changed files (with before/after line counts for any file `> 400` lines), exported signatures for `MM-W10-INT`, targeted test output, and any integration notes. Never edit `NOTES.md`, `BOARD.md`, or `ROADMAP.md` in a worker worktree.

---

## 5. Tactics (the scope guard)

1. **`≤ 450` lines per production file** (`npm run check:file-length`) — extract helpers rather than growing near-ceiling files.
2. **Enforce `DS-01`–`DS-12` & `D-013`/`D-014`:** APCA-safe tokens, `num/den` denominators + `"early"` under `n = 10`, filled candles (never hollow), continuous zoom, `tabular-nums`, true minus `−`, `≥ 44px` targets, no hardcoded gold hexes.
3. **Never blend `trading`, `practice`, and `lab` hypothetical metrics** (`DS-05`, `OD-57`).
4. **Preserve backward compatibility:** existing `mode` (`eval | live | sim | replay`), `prefs.accountView`, and `/api/v1` `include_replay` continue working seamlessly.

---

## 6. Archive (completed milestones & waves through `c2a607b`)

- **Waves `MM-W11`–`MM-W13` (`edf6d0c`, Dec 1):** product convergence, learning-loop collections, journal/Development/Memory pages, SVG chart engine with warm-up, trade references, Practice seal, Shield, telemetry and manifest, owner-typed attachments, authority-tier memory, week reviews. Reported gate 2,280 tests, 0 lint errors. Migration `20261202000000` still unapplied.
- **Waves `MM-W6`–`MM-W9` & Daily Review Charts (`1cb660d` → `dd2a98f`, Nov 27–29):** Archive status (`RM-A4`), agent top-up & TradingView receiver (`RM-A11`, `3b27d9a`), canonical archive reads & legacy `mogmine_bars_1m` retirement (`RM-A14`), Agent write safety (`RM-A7`), Shield API isolation (`RM-A8`), untrusted prose (`RM-K5`), strict OpenAPI schemas (`RM-A9`), storage persist (`RM-A12`), APCA contrast & canvas primitive gates (`RM-B1`, `B2`, `B6`, `D-013`), continuous ~1px zoom (`RM-E2`, `D-014`), `formatRateWithCount` denominators (`RM-B5`), Today decision cockpit (`RM-C1`–`C5`), `/api/v1/session` & `/review-queue` (`RM-C4`, `D5`, `K2`), `"by agent"` provenance (`RM-K1`), `Account Guardrails` vs `Skill Challenges` + planned no-trade days (`RM-H1`, `H2`), Playbook version history (`RM-I1`), Strategy Lab holdout/provenance/slippage/ambiguity (`RM-B4`, `J2`, `J3`, `J5`–`J7`), mobile Trade Detail disclosure (`RM-E6`), UI/state/responsive/a11y gates + 11-step Blueprint E2E suite (`RM-B7`–`B10`, `M4`, `1c10979`), and full-indicator Daily Review charts (`dd2a98f`).
- **Earlier Foundations (`#1`–`#185b`, Waves 1–5, PRs `#282`/`#295`/`#296`):** Fixed `$300` 1R + whole-micro ceiling sizing, Databento 90,840-bar `MES=F` archive + daily `23:00 UTC` cron (`D-015`), Trade Document & Canvas marks, Drills, Cards, Supabase sync, magic-link auth, and UX/Architecture Charter.
