# 30 — Workspaces, Account Classification & Scope Architecture

**Status:** Surface audit complete; expanded workspace & account-scope architecture (`AS-1`–`AS-10`) specified for Wave `MM-W10`. Revised decisions `D1`–`D8` tracked under `OD-57` in [DECISIONS.md](../DECISIONS.md).
**Date:** 2026-11-29 (revised with Three-Workspace Architecture intervention)
**Why now:** Account selection cannot merely be a header data filter (`prefs.accountView`) bolted onto a daily trading journal. The owner spends weeks developing strategies across **systematic research (Strategy Lab)**, **discretionary historical backtesting campaigns (Practice)**, and **multiple real-consequence accounts (Trading)** — all connected through versioned **Playbooks** and the same market-data infrastructure. Settling this persistent working-environment model *before* sweeping `AS-*` across every screen prevents cementing the wrong mental model.

---

## 1. Architectural Spine: Three Working Environments, One Shared Core

MogMine organizes around **three persistent working environments** (`WorkspaceId = "trading" | "practice" | "lab"`). They are **not** three separate apps; they reuse the same charts, trade rows, Pit Stop, review components, risk math, and stores, differentiated by **intent, time model, and write safety**:

| Workspace | Core Activity | Primary Views | Time Model | Write Destination |
| :--- | :--- | :--- | :--- | :--- |
| **`trading`** | Live / evaluation trading with real financial stakes | `Today` · `Journal` · `Review` · `Progress` · `Accounts` | Real wall-clock CME session (`now`) | Explicit active **Trading** account (`writeAccountByWorkspace.trading`) |
| **`practice`** | Discretionary bar-replay campaigns & skill reps | `Session` (Campaign Home) · `Journal` · `Review` · `Progress` · `Challenges` | **Dual clock:** `Actual time` (`recorded_at`) vs `Practice time` (`market_date` + `cursor_time`) | Explicit active **Practice** account & `PracticeSession` (`writeAccountByWorkspace.practice`) |
| **`lab`** | Systematic hypothesis discovery & holdout validation | `Projects` · `Mark` · `Recipes` · `Runs` · `Validation` · `Results` | Historical archived `1m` session ranges | Persistent `ResearchProject` (`mogmine_lab_projects` — never journal trades) |

**Shared across all three environments:**
- **Playbook Library:** Setups · Checklist rules · Immutable version history · Lessons · **Three-tier evidence** (`Lab` vs `Practice` vs `Trading`).
- **Infrastructure:** Databento/Yahoo/TradingView `1m` candle archive · `/api/v1` Agent API · `lightweight-charts` v5 primitives · Fixed per-account `1R` (`$300` standard) · Local + Supabase JSONB persistence.

---

## 2. What the Surface Audit Found in Current Code (`c2a607b`)

### 2.1 Four competing filters & silent mixing
Before `5b0fed2`, four separate filters decided which trades counted (`filterByAccountScope`, `runningStats`, `selectReviewQueue`, and `prefs.accountView`). Across the app:

| Surface | File | Current Practice / Scope Defect |
| :--- | :--- | :--- |
| Header switcher & resolver | `AccountViewPicker.tsx`, `lib/account-view.ts` | Groups accounts into Trading and Practice, **but only changes a read filter**; `resolveAccountView()` silently falls back to `"real"` when selected accounts vanish. |
| Primary / write account | `lib/account-view.ts:101`, `AddTradeSheet.tsx:96` | **Critical defect:** `AddTradeSheet` infers where a new trade is written from `primaryViewAccount(prefs.accountView)`, and `primaryViewAccount()` **can fall back to a practice account** when viewing `"real"` with zero active non-practice accounts! |
| Today screen | `components/TodayScreen.tsx` | Still renders a legacy inline `"Replay"` section in `"real"` view while `Progress` (`RunningStatsCard.tsx`) receives the entire journal and **always drops practice**, even when inspecting a practice account. |
| Workspace resume | `lib/prefs-sanitize.ts` | Persists `accountView` filter, **not** workspace identity, active write destination, practice session cursor, or Strategy Lab project state. |
| Day review & past reviews | `lib/daily-review.ts`, `DayReviewScreen.tsx`, `PastSessionReviews.tsx` | Organized around calendar date + optional single `account_id`; whole-day reviews **mix practice trades in silently** (violating `RM-D2`), and cannot distinguish three backtest passes of the same historical date. |
| Mood, Drills, Playbook Card & Share/Day Cards | `lib/mood.ts`, `lib/drills.ts`, `lib/playbook-card.ts`, `lib/day-card.ts`, `lib/day-sheet.ts` | **Mix practice trades in silently** (only `is_sample` is dropped). |
| Playbook Binder & Lab | `lib/playbook-binder.ts`, `lib/playbook-lab.ts` | Binder **always drops practice**; Lab drops unless `includeReplay`; neither compares `Lab` vs `Practice` vs `Trading` side-by-side. |
| Strategy Lab | `components/StrategyLabWorkspace.tsx` | Uses accounts only for `1R` dollar sizing rather than persistent research-project containers. |
| Agent API | `lib/agent/session.ts`, `app/api/v1/review-queue/route.ts` | Uses single `account_id` + boolean `include_replay`; lacks `account_ids[]`, `workspace`, and `practice_session_id`. |

---

## 3. Core Design Pillars (`AS-1` through `AS-10`)

### 3.1 Account Classification: Purpose vs. Infrastructure (`AS-2`)
`AccountMode = "live" | "eval" | "sim" | "replay"` conflated *purpose* with *execution infrastructure* (an Eval has real financial stakes on sim infra; a Funded prop account can run on sim infra; a Practice campaign can simulate 50K Eval rules without touching real Eval stats).

`TradingAccount` keeps `mode` synced for backward compatibility while adding explicit, orthogonal classification fields:
- **`environment`**: `"trading" | "practice"` (`mode === "replay"` ↔ `"practice"`, else `"trading"`).
- **`purpose`**: `"eval" | "funded" | "personal" | "sim" | "practice"`.
- **`simulated_rules_kind`**: `"none" | "eval" | "funded"` (enables `"Practice · Eval"` campaigns using real `AccountRules` trailing/EOD drawdown floors while staying 100% isolated in `"practice"`).
- **`playbook_ids`**: `string[]` (playbooks trained or traded in this account).
- **`target_reps`** / **`target_sessions`**: `number | null` (e.g. `34/100 repetitions` or `12 sessions` progress bars in Practice).
- **`lifecycle`**: `"active" | "completed" | "passed" | "breached" | "archived"` (`archived` boolean stays `true` iff `lifecycle === "archived"` or explicitly archived).

### 3.2 Separating Workspace, Read View, and Active Write Account (`AS-3`, `AS-4`)
Three distinct state pointers replace overloaded `prefs.accountView`:

| Pointer | Meaning | Safety Invariant |
| :--- | :--- | :--- |
| **`activeWorkspace`** | `"trading" \| "practice" \| "lab"` | Remembered across reloads; explicit user navigation always wins. |
| **`viewByWorkspace`** | `{ trading: AccountView; practice: AccountView }` | Controls **which accounts are inspected** (`"real"`, `"practice"`, `"all"`, or `readonly string[]`). Vanished IDs return an explicit empty/archived state — never silently mutating scope. |
| **`writeAccountByWorkspace`** | `{ trading: string \| null; practice: string \| null }` | Controls **where new trades/plans/sessions record**. **Never** inferred silently from a multi-account read view, **never** falls back across `trading ↔ practice`, and **never** mutated by `/api/v1` agent writes. |

### 3.3 Intelligent Landing & Quiet Agent Activity Awareness (`AS-6`)
**Governing rule:** *Remember explicit user intent, infer useful context, and never silently override the user's workflow.*

| Situation | MogMine Landing / UI Behavior |
| :--- | :--- |
| First launch (no saved workspace) | Open `Today` in **`trading`**. |
| Last working in a Practice session | Resume that `PracticeSession` in **`practice`** (`Resume practice session`). |
| Previous Practice account was archived | Open the Practice Account Directory in **`practice`**. |
| Last working in Strategy Lab | Restore the active `ResearchProject`, recipe, and run in **`lab`**. |
| Explicit tap on `Trading` / `Today` | Always open the current live CME trading session. |
| Several Trading accounts traded today | Group Today's activity cleanly by account. |
| Agent logs trades while away or during Practice | Show a quiet peripheral banner (`"2 new trades in Eval 50K — #02 · Recorded by your agent · [View]"`) **without** switching workspaces or changing `writeAccountByWorkspace`. |

### 3.4 Practice Needs Its Own Concept of Time (`AS-5`)
In Practice, **Actual time** (`recorded_at` / `started_at`, e.g. `Nov 29`) is when the trader does the work (`AGENTS.md §6.5`), while **Practice time** (`market_date` + `cursor_time`, e.g. `Oct 14 · 10:18 CT`) is the historical market being traded. Backtesting `2026-10-14` three times with three management rules produces **three distinct `PracticeSession` records**:
- Stores: `id`, `user_id`, `account_id`, `title`, `market_date`, `cursor_time`, `playbook_id`, `playbook_version`, `plan_id`, `trade_ids[]`, `call_ids[]` (including deliberate `Skip` passes), `review_id`, `lesson`, `status` (`"active" | "paused" | "completed" | "archived"`), and wall-clock `started_at` / `updated_at` / `completed_at`.
- Practice home (`PracticeWorkspaceHome`) never calls itself `"Today"`: it shows the active campaign, historical session date, `Reps` (`34` of `100`), `Result` (`+8.4R`), `Process` (`29/34`), `Current focus`, and **`Resume practice session`**.
- `TradeRecord`, `PlanningSession` (`lib/plans.ts`), and `DailyReview` (`lib/daily-review.ts`) carry optional `account_id?: string | null` and `practice_session_id?: string | null`; `MoodRecord` and `DiscretionCall` inherit scope from `trade_id` or optional `practice_session_id`.

### 3.5 Strategy Lab Research Projects & Three-Tier Playbook Evidence (`AS-7`, `AS-8`)
- **`ResearchProject` (`AS-7`):** Persistent container in Strategy Lab (`id`, `name`, `playbook_id`, `playbook_version`, `r_size_cents`, `r_basis_account_id`, `recipe_ids[]`, `pinned_run_ids[]`, `discovery_dates`, `validation_dates`, `hypothesis`, `conclusion`, `status`). Automated Strategy Lab matches remain strictly hypothetical (`DS-05`) and never enter `mogmine_trades`.
- **Three-Tier Playbook Evidence (`AS-8`):** Every Playbook displays three side-by-side, unblended evidence columns (`DS-03` denominators enforced):
  1. **Strategy Lab (Hypothetical):** *Does the strategy appear to have an edge?*
  2. **Practice (Discretionary Sim):** *Can I recognize and execute it consistently?*
  3. **Trading (Live / Eval Pressure):** *Can I preserve that edge under real consequences?*

---

## 4. Revised Decisions (`D1`–`D8`, tracked as `OD-57`)

| # | Original `docs/30` Question | Revised Architectural Rule (`OD-57`) |
| :--- | :--- | :--- |
| **D1** | Practice is a badge | **Expanded:** Practice (`environment: "practice"`) is both a rich account classification (supporting campaigns & simulated Eval rules) **and** a dedicated persistent working environment (`WorkspaceId = "practice"`). Stored `mode: "replay"` stays backward-compatible. |
| **D2** | Default to all real accounts | **Modified:** First launch defaults to **`trading`** (`"real"` read view). Subsequent launches restore the last active workspace (`trading`, `practice` campaign/session, or `lab` research project). |
| **D3** | Mixed totals | **Agreed (strict `DS-05`):** Never blend `trading`, `practice`, and `lab` hypothetical results into one total or curve. Mixed read views render explicit split `{ trading, practice }` rows. |
| **D4** | Playbook stats | **Agreed + Expanded (`AS-8`):** Playbook views follow the active scope **and** offer side-by-side 3-tier comparison (`Lab` edge · `Practice` execution · `Trading` pressure) without pooling them. |
| **D5** | Guardrails and challenges | **Refined:** Mechanical account guardrails (daily loss, trailing/EOD floor, profit target) belong strictly to one account (including `Practice · Eval` simulation accounts). Skill challenges (Clean Run) can target one account or an explicit account set within the same environment. |
| **D6** | Day-level records unscoped | **Overruled:** Practice plans and reviews require `account_id` + `practice_session_id` so multiple passes on one historical date never collide. Trade-linked `mood_records` and `calls` inherit scope from their trade (with optional direct `practice_session_id` for standalone Skip calls). |
| **D7** | Strategy Lab isn't an account | **Partially agreed (`AS-7`):** Hypothetical runs never enter journal trades, **but** Strategy Lab gains persistent `ResearchProject` containers linked to playbooks and R-sizing basis. |
| **D8** | Agent account scope | **Expanded (`AS-9`):** `/api/v1` accepts `account_ids` (list), `workspace` (`trading \| practice`), and `practice_session_id` (keeping `include_replay` working for one release). Agent writes never mutate the user's UI workspace or `writeAccountByWorkspace`. |

---

## 5. Package Map (`AS-1`–`AS-10`, Preserving & Mapping Prior `AS-1`–`AS-6`)

| Package | Responsibility | Maps From Old `docs/30` | Wave `MM-W10` Lane |
| :--- | :--- | :--- | :--- |
| **`AS-1`** | Canonical account scoping & elimination of silent mixing across mood, day review, past reviews, drills, playbook cards, share/day cards, and split `{ trading, practice }` stats | Old `AS-1` + `AS-2` (stats) | `MM-W10-02` (+ `06`, `08`) |
| **`AS-2`** | Account classifications (`environment`, `purpose`, `simulated_rules_kind`, campaign targets, `lifecycle`), `"Practice"` badges, and grouped Account Directory | Old `AS-4` (expanded) | `MM-W10-01` (model) + `MM-W10-03` (UI) |
| **`AS-3`** | Three-workspace state (`trading \| practice \| lab`), workspace switcher, scoped `AccountViewPicker`, and persistent resume state | New | `MM-W10-01` (state) + `MM-W10-04` (UI) |
| **`AS-4`** | Strict separation of read scope (`viewByWorkspace`) from active write destination (`writeAccountByWorkspace`); fix `primaryViewAccount()` fallback hazard | New (defect fix) | `MM-W10-01` (logic) + `MM-W10-03` (`AddTradeSheet`) |
| **`AS-5`** | Practice campaigns & resumable historical `PracticeSession`s (`Actual time` vs `Practice time`, multiple passes per market date, `PracticeWorkspaceHome`) | New | `MM-W10-05` |
| **`AS-6`** | Context-aware `Today` (account-grouped multi-account activity, drop legacy inline replay block), session-scoped plans/reviews (`D6`), and quiet agent-activity banner | Old `AS-3` (expanded) | `MM-W10-04` (banner) + `MM-W10-06` (`Today`/plans/reviews) |
| **`AS-7`** | Persistent Strategy Lab `ResearchProject` containers & workspace resume | New (`D7`) | `MM-W10-07` |
| **`AS-8`** | Three-tier Playbook evidence (`Strategy Lab \| Practice \| Trading` side-by-side comparison) | Old `AS-2` (playbooks, expanded `D4`) | `MM-W10-08` |
| **`AS-9`** | Workspace-, `account_ids`-, and `practice_session_id`-aware Agent API (`/session`, `/review-queue`, `/records`, OpenAPI, house rules) | Old `AS-5` (expanded `D8`) | `MM-W10-09` |
| **`AS-10`** | Cross-workspace isolation, write-guard, landing/resume, and source-scan regression suite (`isReplayAccount` / `isPracticeAccount` banned from ad-hoc screen `.filter(`) | Old `AS-6` (expanded) | `MM-W10-09` (+ Integrator gate) |

---

## 6. Frozen Cross-Agent TypeScript Contracts (for Wave `MM-W10`)

Workers in parallel worktrees MUST code against these exact field names and pure signatures:

```ts
// lib/accounts.ts (AS-2a)
export type AccountEnvironment = "trading" | "practice";
export type AccountPurpose = "eval" | "funded" | "personal" | "sim" | "practice";
export type SimulatedRulesKind = "none" | "eval" | "funded";
export type AccountLifecycle = "active" | "completed" | "passed" | "breached" | "archived";
// Optional fields on TradingAccount (legacy `mode` stays synced: environment === "practice" <-> mode === "replay"):
//   environment?: AccountEnvironment;
//   purpose?: AccountPurpose;
//   simulated_rules_kind?: SimulatedRulesKind;
//   playbook_ids?: readonly string[];
//   target_reps?: number | null;
//   target_sessions?: number | null;
//   lifecycle?: AccountLifecycle;
export function accountEnvironment(account?: { mode?: string; environment?: string } | null): AccountEnvironment;
export function isPracticeAccount(account?: { mode?: string; environment?: string } | null): boolean;

// lib/account-view.ts (AS-1 / AS-4a)
export type AccountView = "real" | "practice" | "all" | readonly string[];
export interface SplitTrades<T> { trading: T[]; practice: T[]; unassigned: T[] }

// lib/workspace-state.ts (AS-3a / AS-4a)
export type WorkspaceId = "trading" | "practice" | "lab";
export interface WorkspaceWriteTargets { trading: string | null; practice: string | null }
export interface WorkspaceViews { trading: AccountView; practice: AccountView }
export interface WorkspaceResumeState {
  lastWorkspace: WorkspaceId;
  practice: { accountId: string | null; sessionId: string | null; marketDate: string | null; cursorTime: string | null };
  lab: { projectId: string | null; recipeId: string | null; runId: string | null; tab: string | null };
}

// Optional linkage fields added backward-compatibly on TradeRecord, PlanningSession, DailyReview, DiscretionCall:
//   account_id?: string | null;
//   practice_session_id?: string | null;
```
