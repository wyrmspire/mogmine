# 35 — `MM-W14`: pre-trial acceptance

Status: **in progress** (2026-12-01). Baseline `main` @ `edf6d0c`. Input: owner review of W11–W13 and the "Wave 14 should be smaller" message. Supersedes docs/34 for follow-ups. Branch `wave/mm-w14-integration`; **not merged until the owner applies the W13 migration.**

**Theme:** the infrastructure should start serving the trader. Close chart truth, attachment lifecycle, memory verification and clock semantics. Then stop, accept, and use the app. Further analytical work grows out of real trading questions.

## 1. Pre-trial checklist (owner) → mapping

| # | Item | Lane / owner | State |
|---|---|---|---|
| 1 | Review and apply the W13 migration | Owner applies (Grok paste); lane A amends the unapplied file only | owner |
| 2 | Verify personal journal and agent sandbox isolation | Owner, read-only; record exact IDs/emails, no merging | owner |
| 3 | Chart symbol, Practice scope, point-in-time levels | C1 | build |
| 4 | PNG rasterization and real agent image inspection | C2 build; real agent test is the owner/Tappy step | build + owner |
| 5 | Journal attachment viewing and removal | A | build |
| 6 | Memory evidence and confirmation authority | M | build |
| 7 | Activity date vs market-session semantics | M | build |
| 8 | Gallery review of new pages and charts | Lead (integration) | build + owner |
| 9 | Signed-in desktop and real-phone acceptance (docs/34 §4) | Owner | owner |
| 10 | Full learning loop through a new agent conversation | In-process test (lead) + live run (owner/Tappy) | build + owner |

## 2. Packages (existing IDs kept)

| Lane | Package | IDs |
|---|---|---|
| C1 | Practice scope inheritance, symbol guard, entry-time levels, EMA seed, warm-up provenance | RM-X3, RM-X4, RM-X7 |
| C2 | Trade grammar in SVG (fills, partial exits, stop moves), truth styling, PNG rasterizer, one framing hint | RM-X3, RM-X4 |
| A | One attachment relationship, pending/ready upload lifecycle, delete, timeline thumbnails, backup truth | RM-P7, RM-P12 |
| M | Server-verified procedures and observations, two clocks in State/Development, briefing consistency | RM-P8, RM-P9, RM-P13, RM-P14 |

## 3. The four clocks

One clock must not replace the others. Each answers a different question.

| Clock | Definition | Used for |
|---|---|---|
| **Actual activity date** | America/Chicago calendar day of when the work was done (`lib/activity-time.ts`) | Development workload, journaling, Practice repetitions |
| **Market session date** | `sessionDate()`; rolls at 17:00 America/Chicago | Trading performance, session preparation, plans, daily/week reviews |
| **Historical cursor** | A Practice pass's `cursor_time` | What information was available in Practice; seals charts, levels, skills |
| **Record creation time** | `recorded_at` / `created_at` | Audit and provenance |

## 4. Canonical attachment rule

Rows in `mogmine_plan_attachments` (`owner_type` + `plan_id` as the owner id) are the **only** authoritative relationship. `plan.attachments` and `journal_entry.attachment_ids` are legacy read fallbacks (used only when no rows exist) and are no longer written by new code. A row is `pending` until the stored object is confirmed, then `ready`; readers see only `ready`.

Backup covers attachment **metadata**. Original image objects are **not** exported; restore reports `missing_objects` rather than claiming success. Object export is deferred and needs an owner call.

## 5. Truth classes on charts

`verified` (stored trade, canonical level: solid) · `plan` (dashed) · `hypothetical` (dotted, tagged) · `annotation` (muted, agent marker). Agents may send `plan`, `hypothetical` or `annotation`; `verified` is stamped by the server only. Canonical levels resolve at **entry** (`levels_at: "entry"`, the default with a `trade_id`) so a decision is never explained with later structure. `chart_end` is hindsight and is labelled as such.

## 6. Deferred (Analytical Workbench, docs/32, `RM-X5`–`RM-X8`)

ADR conventions, calculated level shelves, structural stop placement, target and range relationships, impulse vs pullback volume, scalp vs extended-target reasoning, composable recipes, persistent investigations, learning-transfer assessment, multi-chart compositions. **First study after the trial: structural stop placement**, which exercises the journal, goals, skills, charts, Playbooks, Practice and memory. Build ADR and shelves only as that study needs them.

## 7. Owner steps after the wave

1. Apply the migration, rename it to the recorded version, then merge the PR.
2. Verify personal journal vs agent sandbox identities (read-only).
3. Signed-in desktop and real-phone walk of docs/34 §4.
4. Run the learning loop in a fresh agent conversation (Tappy) using `/briefing`.

## 8. Known open

`MFE/MAE` fields absent from trade reads; backup of image objects; Globex-evening handling is now explicit per clock (§3).
