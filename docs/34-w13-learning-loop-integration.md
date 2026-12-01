# 34 — `MM-W13`: learning-loop integration and experience pass

Status: **built** (2026-12-02) on `wave/mm-w13-integration` — see notes/handoffs/2026-12-02-w13-integration.md; migration and signed-in acceptance (§4) pending. **Follow-ups are superseded by [docs/35](35-w14-pre-trial-acceptance.md).** Input: the external review of the `MM-W12` diff (owner-supplied, 2026-12-01), reconciled here against `main` at `2da9ec6`. Builds on [docs/32](32-analytical-workbench.md) (§7b agentic charting) and [docs/33](33-capability-audit.md) (W12 contracts).

**Theme:** no new disconnected infrastructure. Make Journal, Development, Memory, charts and skills work as one application, then prove it with one signed-in end-to-end workflow.

## 1. Review reconciled against `main`

| Review point | Status on `main` |
|---|---|
| Learning-loop migration unapplied | **Stale.** Applied 2026-12-01 as `20261201072013` (RLS, owner policies, triggers, 17-table restore allowlist verified). Sync/backup/owner isolation still need a signed-in check. |
| SVG VWAP/EMA computed from the window only (viewport changes indicator values) | **Confirmed** (W12-S handoff: no warm-up, session VWAP from window bars). P0. |
| Chart positions/levels are agent-supplied prices, no trade/level references | Confirmed. |
| No Practice/sealed cutoff or Shield in the chart document | Confirmed. |
| Weekly review needs a week goal first | **Confirmed** (W12-D handoff: notes need a week goal). |
| Activity time differs: Development uses pass `started_at`, Journal uses pass `updated_at` | **Confirmed** (W12-D vs W12-J handoffs). |
| Playbook-trade targets can mix Trading and Practice | Not verified; check in P0-2. |
| Agents may confirm any memory kind | Confirmed — matches the owner's earlier "agents may confirm" decision; the review proposes authority tiers (§3, owner decision). |
| Briefing: empty vs failed reads indistinct, UTC calendar, evidence counts only | Confirmed (W12-M handoff: failed reads → empty sections; UTC month/week). |
| skills/run: no Practice cursor boundary; R basis from current prefs, not frozen trade values | Not verified; check in P0-3. |
| Journal attachments: counts only; plan `#plan-` anchors missing | Confirmed (W12-J handoff). |
| New pages only reachable from Tune | Confirmed. |

## 2. Packages (existing IDs kept)

### P0 — integrity

| # | Package | Acceptance | IDs |
|---|---|---|---|
| P0-1 | **One activity-time policy.** A single helper for "when was this work done" used by Journal, Development, State and Practice reps. Add a server-stamped `recorded_at` to trades (agent and app writes) going forward; legacy trades fall back to one documented rule. | The same Practice trade lands on the same day in Journal, Development and State; tests pin the fallback. | RM-P9, RM-P13, RM-P8 |
| P0-2 | **Honest progress.** Practice reps count only qualifying work (on a valid pass, not archived); `playbook_trades` is split by environment and never encourages extra live trades; weekly evidence groups Practice by actual time, showing market date separately. | Progress tests for each rule; no mixed-environment totals. | RM-P13 |
| P0-3 | **Chart and skill truth.** Renderer reuses canonical VWAP/EMA with warm-up history so the value at a timestamp is viewport-independent; chart documents accept `trade_id` (positions from the stored trade) and canonical level keys; `practice_session_id` / sealed cutoff and `shield` apply to the whole artifact (SVG source, metadata, scale extents). skills/run honours a Practice cursor and uses the trade's frozen R basis. | Same timestamp → same indicator value at two zooms; a sealed chart contains no post-cursor data; Shield output has no dollars/size anywhere. | RM-X3, RM-X4, RM-X7 |
| P0-4 | **Memory authority** (see §3 for the decision). | Agents cannot make a preference, strategy rule or decision authoritative on their own. | RM-P14 |
| P0-5 | **Weekly review without a goal.** The week review stores on its own (or creates a lightweight week record) so it saves with no objective set. | Saving notes on a week with no focus works. | RM-P15 |

### P1 — experience and connections

| # | Package | Acceptance | IDs |
|---|---|---|---|
| P1-1 | **Navigation.** Journal and Development become primary destinations (nav placement is an owner decision, §3); Memory and State are supporting destinations; Tune stops being the place every new capability goes. | Each primary page reachable in one tap on phone and desktop. | RM-P10, new RM-P16 |
| P1-2 | **Attachments everywhere.** Journal entries show and upload screenshots (private store), plan `#plan-` anchors exist, removing a screenshot deletes its object (needs a delete policy migration). | Upload, view and remove on a journal entry and a plan. | RM-P7, RM-P12 |
| P1-3 | **Charts as evidence.** Save a rendered chart (SVG + render manifest: data source, cutoff, calculation versions, parameters, evidence refs) as an attachment on a journal entry, plan, Playbook, review or memory. | A saved chart re-renders identically from its manifest. | RM-X4 |
| P1-4 | **Agent eyes (first slice of docs/32 §7b).** Automatic framing defaults, layout telemetry (pixels/candle, range compression, collisions, dropped labels with reasons), PNG preview returned inline, bounded correction loop. | The agent can render, read telemetry, view the PNG and fix one framing problem. | RM-X3, RM-X4 |
| P1-5 | **Connected development.** Month objective → weekly focus → daily plan (plan shows the week focus) → briefing includes active goals with computed progress (shared calendar logic with Development, owner time zone). | Briefing and Development show the same progress for the same week. | RM-P13, RM-P14 |
| P1-6 | **Briefing quality.** Distinguish failed reads from empty; scope journal, review work and candidates; include evidence refs; flag procedures whose API version is stale; rank by task relevance, not recency. | Tests for each; briefing stays < 20 KB. | RM-P14 |
| P1-7 | **Journal → memory.** "Keep this as a lesson" on an entry creates a memory with the entry as evidence. | One tap from reflection to memory. | RM-P12, RM-P14 |
| P1-8 | **Gallery check.** Component gallery renders chart styles and the new pages at phone and desktop widths. | Screens reviewed in the gallery before acceptance. | RM-P10 |

### P2 — after acceptance

ADR conventions, level shelves, stop-location, target relationship, impulse volume and pullback quality as optional versioned skills (RM-X5, RM-X6, RM-X8); recipe composition through the API (RM-X7 levels 3–6); persistent investigations / intelligence queue; learning-transfer evaluation.

## 3. Owner decisions

**Status (2026-12-01):** owner said "next wave" with these open; the lead dispatched with the recommended defaults below (overridable):
- Memory authority: the tier table as written.
- Navigation: the Feed tab becomes **Journal** (active on `/journal` and `/feed`; Journal links to the trade list); **Development** and **Memory** sit under **Review** (Review tab active on `/review`, `/development`, `/memory`, with a sub-nav). Tune keeps settings and tools only.
- Week review: its own record (`week_reviews` collection, one migration together with the screenshot delete policy).

1. **Memory authority tiers** (recommended default):

   | Kind | Agent may confirm? |
   |---|---|
   | `procedure` (verified by a successful API call) | yes — `confirmed_by: agent`, basis `verified_procedure` |
   | `observation` from a deterministic calculation | yes — basis `deterministic`, with evidence refs |
   | `preference`, `decision`, strategy rule changes | no — trader only |
   | `strategy`, `hypothesis` about performance | no — stays candidate until evaluated with evidence, then trader confirms |
   | `lesson` | candidate by default; trader confirms |

   Adds `confirmation_basis` to the memory record; the briefing shows the basis.
2. **Primary navigation:** which tabs Journal and Development replace or join (e.g. Feed → Journal, Development under Review).
3. **Week review storage:** its own record (recommended) vs a lightweight week goal.

## 4. Acceptance: one complete signed-in workflow (`RM-P11`)

On production, signed in, desktop and phone:

1. Set a monthly objective and this week's focus.
2. Prepare a session plan (the week focus is visible) with a screenshot.
3. Record a trade or Practice rep (agent or app).
4. Agent runs an analytical skill on that trade.
5. Agent renders a verified chart of the trade (trade_id, canonical indicators) and saves it on a journal reflection.
6. Write the reflection; keep a lesson in memory from it.
7. A new agent conversation reads `/briefing` and retrieves that lesson and the goals with progress.

Pass = every step works without a workaround, each record links to the others, and nothing shows data from another workspace or after a Practice cursor.

## 5. Not in this wave

New entry kinds, new collections beyond what P0-5 needs, intelligence queue, recipe composition, more chart modes.
