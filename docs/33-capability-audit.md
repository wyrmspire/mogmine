# 33 — Capability audit and the learning-loop wave (`MM-W12`)

Audit of `main` at `cba3f4a` (2026-12-01) against the product direction (journal, development, memory, planning, SVG charts, analytical capabilities), plus the frozen contract for wave `MM-W12`. Lead: Claude (Opus 5.5). Workers: Claude Sonnet lanes in worktrees.

**Rule for this doc:** documented ≠ implemented. A route, type or passing unit test is not a finished capability. Nothing below was verified in production or in a browser.

## 1. Audit (where we stand)

| Area | Verdict | Exists in code | Missing |
|---|---|---|---|
| Journal | partial | `/journal`: read-only derived timeline (`lib/journal-timeline.ts`, `JournalScreen.tsx`) over plans, trades, Practice passes, Lab runs/projects, daily reviews | standalone entries (reflections, observations, check-ins, lessons); links to records; agent journal read/write; Practice ordered by actual time (`RM-P9`) |
| Development & goals | mostly not started | daily reviews (date/account/pass), challenges, current focus, drills, Practice `target_reps`, 3-tier Playbook evidence | weekly/monthly reviews, persistent objectives, computed progress, transfer evidence, history |
| Agent memory | not started | nearest: house rules (code-versioned), `/guide`, `/vocabulary`, computed `/review-queue` | knowledge model, provenance/confirmation, retrieval, briefing, intelligence queue |
| Planning | most complete | `PlanningSession`: levels/zones, bias, observations, watched Playbooks, cutoff anchor, revisions, account/pass scope, shared-prep scope kind; UI and agent writes; levels cutoff (B-14); private attachment store live (`20261201064130`) | UI picker still base64 (`RM-P7`); structured thesis/invalidation/targets/management; weekly/monthly planning; screenshot cutoff in Practice |
| SVG charts | not started | none (`Untitled.svg` was never committed). Reusable: `docs/15` render grammar in `lib/trade-document.ts`, `chart-levels.ts`, `chart-indicators.ts`, `volume.ts`, `ema.ts`, `session-indicators.ts`, Strategy Lab `vwap.ts`; canvas share cards prove pure-composition rendering | chart document, SVG renderer, agent endpoint |
| Analytical capabilities | strong base | Strategy Lab versioned skill registry (`id@major`, known-before/after-entry guard), skills (levels, EMA profile, MTF, volume, clock, context, measures), conditions, recipes, holdout runner; agent discovery `GET /api/v1/strategy-lab/skills` | agent execution/configuration/composition; skills over journal trades; ADR as configurable skill; shelves; observation kinds |

**Key finding:** the Strategy Lab skill registry is the Analytical Workbench foundation ([docs/32](32-analytical-workbench.md)). Expose it; do not build a competing engine.

## 2. Revised sequence (owner, 2026-12-01)

Build thin but complete vertical slices of the whole learning loop **before** the operational trial; deepen them through use.

1. Close `RM-P6`–`RM-P11`.
2. Writable Journal foundation (`RM-P12`).
3. Minimum Development: monthly objective, weekly focus, weekly review, linked Practice targets (`RM-P13`).
4. Persistent Memory + agent briefing (`RM-P14`).
5. Shared chart contract + SVG renderer (`RM-X3`, `RM-X4`, after `RM-X1`).
6. Agent discovery + execution of existing approved skills (`RM-X7` levels 1–2).
7. Integrated acceptance and operational trial (`RM-P11`).
8. Then intelligence queue, recipe composition, learning-transfer, based on real use.

## 3. Wave `MM-W12` lanes

| Lane | Package | Depends on |
|---|---|---|
| **F** foundation | Three new synchronized collections (`journal_entries`, `goals`, `memories`): types + sanitizers, persistence registration (contract, registry, local + Supabase adapters, commands, backup), one unapplied migration, agent `/records/{type}` enablement with write checks | — |
| **S** SVG | `lib/chart-svg/` chart document + deterministic SVG renderer; `POST /api/v1/charts/render` from archived candles | — |
| **K** skills | Agent execution of existing registry skills at a point in time on a symbol (`POST /api/v1/strategy-lab/skills/run`), no lookahead | — |
| **J** journal | Write UI for entries on `/journal`, entries in the timeline, record links, `RM-P9` dual-clock fix | F |
| **D** development | `/development`: monthly objective, weekly focus, computed progress, weekly review | F |
| **M** memory | Memory review UI (confirm/reject/supersede), `GET /api/v1/briefing` | F |

Planning (structured intentions, `RM-P7` picker) follows in the next slice.

## 4. Frozen data contracts

All three are per-owner JSON records in the standard `mogmine_<table>(user_id, id, record jsonb, created_at, updated_at)` shape, owner RLS, sync and backup like `practice_sessions`. Agent writes stamp `created_by` (`TradeOrigin`) server-side.

**Shared reference type**

```ts
type RecordRef = { type: "trades" | "plans" | "daily_reviews" | "practice_sessions" | "lab_projects" | "playbooks" | "calls" | "journal_entries" | "goals" | "memories"; id: string };
```

**`journal_entries`** — `lib/journal-entries.ts`

```ts
interface JournalEntry {
  id: string; user_id: string;
  kind: "reflection" | "observation" | "lesson" | "check_in" | "preparation" | "note";
  title?: string;                 // ≤ 200
  body: string;                   // ≤ 20000, may be empty only for check_in
  recorded_at: string;            // ISO UTC, actual time the trader wrote it (dual clock)
  market_at?: string | null;      // ISO UTC, the market moment it is about (e.g. replay time)
  workspace: "trading" | "practice" | "lab";
  account_id?: string | null; practice_session_id?: string | null;   // pass only with an account
  refs: RecordRef[];              // ≤ 50
  attachment_ids: string[];       // UUIDs in mogmine_plan_attachments (or future attachment store), ≤ 20
  check_in?: { mood?: 1|2|3|4|5; energy?: 1|2|3|4|5; focus?: 1|2|3|4|5; sleep_hours?: number /*0–24*/ };
  tags: string[];                 // ≤ 30
  created_by?: TradeOrigin;
  created_at: string; updated_at: string; archived?: boolean;
}
```

**`goals`** — `lib/goals.ts`. Progress is **computed** from existing records, never stored as counters.

```ts
interface Goal {
  id: string; user_id: string;
  horizon: "month" | "week";
  period: string;                 // "2026-12" (month) or ISO week "2026-W49"
  title: string;                  // ≤ 200
  description?: string;           // ≤ 5000
  status: "active" | "done" | "dropped";
  parent_goal_id?: string | null; // a week focus can serve a month objective
  targets: GoalTarget[];          // ≤ 10
  links: RecordRef[];             // accounts are referenced via targets; playbooks, projects, campaigns here
  review?: { saved_at: string; went_well: string; to_improve: string; next_focus: string } | null; // weekly review
  created_by?: TradeOrigin;
  created_at: string; updated_at: string; archived?: boolean;
}
type GoalTarget = {
  kind: "practice_reps" | "reviewed_sessions" | "drills" | "playbook_trades" | "custom";
  target: number;                 // positive integer
  account_id?: string | null; playbook_id?: string | null;
  label?: string;                 // required for custom
};
```

**`memories`** — `lib/memory.ts`

```ts
interface MemoryEntry {
  id: string; user_id: string;
  kind: "procedure" | "strategy" | "preference" | "observation" | "lesson" | "hypothesis" | "decision";
  title: string;                  // ≤ 200
  body: string;                   // ≤ 10000
  scope: { workspace?: "trading" | "practice" | "lab"; account_id?: string; playbook_id?: string; skill?: string; api_version?: string };
  status: "candidate" | "confirmed" | "superseded" | "rejected";
  evidence: RecordRef[];          // ≤ 50
  provenance: { source: "agent" | "trader"; token_prefix?: string; at: string };
  version: number;                // 1, 2, …; a revision is a new entry with supersedes_id
  supersedes_id?: string | null;
  confirmed_at?: string | null;
  confirmed_by?: "agent" | "trader" | null; // who confirmed; absent on a confirmed entry reads as trader
  review_after?: string | null;   // ISO date: re-check when stale
  tags: string[];
  created_at: string; updated_at: string; archived?: boolean;
}
```

**Memory rules (owner decision 2026-12-01):** agents may create or update entries with status `candidate` or `confirmed`; when an agent sets `confirmed` the server stamps `confirmed_at = now` and `confirmed_by = "agent"`, and any client-supplied `confirmed_at`/`confirmed_by` is ignored. Agents may not edit, un-confirm or archive an entry confirmed by the trader (they submit a new entry with `supersedes_id`); agent-confirmed entries stay editable by agents. Rejecting and superseding, and trader confirmation (`confirmed_by = "trader"`), happen in the UI. Provenance is stamped server-side.

**Chart document** (lane S) — `lib/chart-svg/document.ts`: `{ symbol, timeframe, from, to, width, height, theme?: "dark"|"light", layers: { candles: true, volume?: "overlay"|"pane"|false, vwap?, ema?: number[], levels?: {price,label,role}[], shelves?: {low,high,label,constituents:string[]}[], positions?: {entry,stop?,target?,exit?,side,entry_at,exit_at?}[], annotations?: {at,price,text}[] } }`. Prices and times come from archived candles; the price scale also covers in-document positions, levels and shelves.

## 5. Owner decisions

Settled 2026-12-01:
- **Agents may confirm memories.** Every confirmation records `confirmed_by: "agent" | "trader"`; agents cannot change or un-confirm a trader-confirmed entry. The trader can review, reject or supersede anything.
- **Weekly review is a place, not a form.** A review space you enter for the week: every daily review of the week side by side with its trades, plans and Practice, room for notes, and next week's plan/focus. Daily review gets the same treatment over time (it should feel like a working session, not a page that is "just there"). Tracked as `RM-P15`; lane D builds the first weekly version.
- **Migrations:** the lead hands the owner a ready Grok paste after integration.

Open:
- Should the weekly review stay stored on the week goal (this wave) or become its own record once the review space grows?
