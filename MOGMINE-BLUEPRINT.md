# MOGMINE-BLUEPRINT.md — Canonical Project Map & Owner Directives

> **Read this after AGENTS.md, before BOARD.md.** This is the living map of what
> MogMine currently *is*: product identity, subsystem maturity, the authority
> hierarchy for conflicting documents, locked owner decisions, and the current
> release objective. Where an older document conflicts with this one on
> **current state, priorities, or the definition of R**, this document wins.
> Design detail still lives in the specs; settled choices still live in
> DECISIONS.md. Update this file when a work package changes a maturity level
> or a priority — a stale blueprint is worse than none.
>
> Established 2026-11-24 by the owner (Chris) from the deep project coherence
> audit of the 2026-11-24 snapshot (HEAD `9248cf9`). Maintained by Tappy
> (owner's agent) on the owner's instruction.

---

## 1. What MogMine is

MogMine is a **personal trading development system**, not just a trade logger.
Its parts are stages of one feedback loop:

**Prepare → Execute → Collect evidence → Reflect → Investigate → Feed back
into the next session.**

The product has five shared responsibilities beyond the three working environments: the **Journal** is the chronological record, **Playbooks** organize strategy knowledge, **State** explains the current journal to the trader and authorized agents, **Development** manages improvement over time, and **diagnostics** verify the software. Persistent Memory and Intelligence may compound verified knowledge later. They remain subordinate to current permissions, schemas, house rules and confirmed trader decisions. These responsibilities do not imply separate top-level navigation items.

A conventional journal asks "how much money did I make?" MogMine asks: What
was I expecting? What did I actually do? What objectively happened in the
market? Where did my discretionary judgment help or hurt? Under which
conditions does this setup work? Am I improving as a trader?

Three persistent working environments organize daily and multi-week work around
one shared Playbook library and candle/risk infrastructure ([docs/30](docs/30-account-scope.md), `OD-57`):

- **Trading (`trading`)** — real-world and prop evaluation execution (`Today`,
  `Journal`, `Review`, `Progress`, `Accounts`) on wall-clock market sessions:
  *Can I preserve the edge under actual pressure?*
- **Practice (`practice`)** — discretionary bar-replay campaigns and resumable
  historical `PracticeSession`s (`Actual time` when working vs `Practice time`
  being replayed, with optional simulated evaluation rules): *Can I recognize
  and execute the strategy consistently?*
- **Strategy Lab (`lab`)** — systematic research inside persistent
  `ResearchProject` containers (frozen recipes, holdout splits, hypothetical
  runs): *Does the strategy appear to have an edge?*

Two separations define the product and must never be blurred:

- **Strategy quality vs practice execution vs live execution** (Strategy Lab
  tests market opportunity; Practice tests discretionary execution without
  capital risk; Trading records real-consequence execution — compared side by
  side on Playbooks, never blended into one total).
- **Read scope vs active workspace vs write destination** (`viewByWorkspace`
  chooses which accounts are inspected; `writeAccountByWorkspace` explicitly
  chooses where new trades/sessions record and is never silently inferred from
  a multi-account view or mutated by external agent writes).
- **Recorded facts vs derived facts vs visualization** (what the trader
  reported, what derivation establishes, what candles suggest, what the chart
  shows — see docs/15). A price observation is not an execution event.

Project-wide invariant: **MogMine must know the difference between what
happened, what was known at the time, and what was learned afterward.**
Planning revisions, mood timestamps, discretionary-call timestamps,
point-in-time levels, and Strategy Lab known-at rules all serve this.

## 2. Owner decisions locked 2026-11-24 — R and position sizing

These are the owner's own definitions, stated directly. They supersede any
older description of R anywhere in this repository (including older text in
AGENTS.md, DECISIONS.md, and the swarm decision documents).

1. **1R is the account's fixed risk unit. The owner's standard unit is $300.**
   It is a per-account setting and may change, but at any moment it is a
   single fixed dollar figure — it is *not* derived from any trade's stop.
2. **At entry, the trader declares a risk fraction** — full, half, quarter
   risk — based on setup quality (an A+ setup gets more of the unit, a C−
   setup gets less). The fraction is the trader's intent and is recorded.
3. **The system sizes the position from the fraction and the stop.**
   Target dollars = fraction × account unit. Contracts = target dollars ÷
   (stop distance in points × the instrument's dollars-per-point), rounded to
   the nearest whole contract. You cannot trade fractional contracts, so the
   *actual* dollars risked will differ slightly from the target — record the
   actual.
   - Worked example (owner's): quarter risk on a $300 unit = $75 target.
     A 15-point stop on MES (micro = $5/point) risks $75 on 1 micro → the
     trade is 1 micro, $75 actually risked, 0.25R consumed. That trade must
     run 4× its risk (60 points) to return +1R.
4. **Result R = trade P&L ÷ account unit.** Risk consumed = actual initial
   dollars risked ÷ account unit. The old stop-width multiple
   (`rMultiple()`, P&L ÷ that trade's initial risk) is a *different number
   answering a different question* and must not be presented as "R" anywhere.
5. **Dollars-per-point is per instrument — never hard-code $5.** MES micro =
   $5/pt; MNQ micro = $2/pt; other instruments differ again. Sizing requires
   an instrument spec table (point value, tick size, tick value) that every
   sizing calculation reads from.
6. **The R migration is one release boundary.** Every consumer must agree in
   the same release: trade detail, summaries, Trade Cards, Day Cards,
   challenges, playbook statistics, drills, daily reviews, selectors,
   AI descriptions (`lib/describe.ts`), and the agent house rules. A release
   where one surface says 2R and another says 0.5R for the same trade is a
   failed release — both numbers look plausible, which is what makes the
   split dangerous.

## 3. Current release objective: PRODUCT CONVERGENCE

The audit's verdict: the vision is coherent (9/10) but integration is the
weak point (end-to-end integration 5.5/10, production readiness 4.5/10).
Individual systems are being built faster than the product is being
assembled, exercised, and reconciled. Until the priorities below are done,
**do not start new feature areas**. The next milestone is the whole machine
behaving like one machine, demonstrated by the acceptance scenario in §6.

Priority order:

1. **This blueprint / baseline reconciliation.** (Done — this document.
   Keep it current.)
2. **Trust and identity.** Verify the intended personal journal and preserve the dedicated agent sandbox. Never transfer records or keys across identities without explicit approval and recoverable exports.
3. **Finish partial capabilities.** Complete W10 Playbook evidence, durable screenshot planning, Practice integrity and production wiring before treating their foundations as finished.
4. **State, journal and visual foundation.** Give the trader and agents one scoped aggregate state read, one canonical chronology, and a coherent readable shell before deeper intelligence work.
5. **Financial and temporal truth.** Complete the R migration per §2 as one
   release boundary (the RS-* packages). Reconcile the overlapping evidence
   paths (`deriveTrade`, `observeTrade`, `buildMarks`, `excursions`,
   `validateTradeAgainstBars`, `buildHindsight`) so chart, statistics, and
   AI description cannot disagree about the same trade. Mind the fill-match
   edge case: a fill shifted to a matched bar's open must not admit that
   bar's whole range as sequenced evidence — 1-minute OHLC cannot establish
   which price came first.
6. **Permanent candle archive — landed (`e164930` PR #282, `4b9b75e` PR #296, `3b27d9a`).**
   `mogmine_market_candles` holds Databento `MES=F` 1m history (never overwritten
   by Yahoo), `GET /api/cron/archive-topup` runs daily at `23:00 UTC` (`D-015`),
   and `/api/v1/market/tradingview` fills live gaps (`2edd1ae`). Old PR #71 was
   closed as superseded by #282.
7. **Sync & write integrity — landed (`1cb660d`, `3739a01`, `MM-W7`).**
   `expectedUpdatedAt` OCC, `Idempotency-Key`, `If-Match`, hydration quarantine,
   `navigator.storage.persist()`, and backup recovery are integrated.
8. **AI operation contract — landed (`1cb660d`, `MM-W7`, `MM-W8`).**
   `/vocabulary`, `/checks/trade`, `/candles`, `/levels`, `/review-queue`,
   `/session`, strict OpenAPI 3.1 write schemas, `"by agent"` UI provenance, and
   untrusted user-text markers (`HR-13`) are live.
9. **Three Working Environments & Account Scope — integrated foundation (2026-11-30).**
   See [docs/30](docs/30-account-scope.md), `OD-57`, and `AS-1`–`AS-10`.
   Stop treating account selection as a header-only filter: separate
   `activeWorkspace` (`trading | practice | lab`), `viewByWorkspace` (read
   scope), and `writeAccountByWorkspace` (explicit write target, never inferred
   from a multi-account view or mutated by agents); introduce rich account
   classification (`environment` × `purpose` × `simulated_rules_kind`),
   dual-clock resumable `PracticeSession`s, persistent Strategy Lab
   `ResearchProject`s, and side-by-side 3-tier Playbook evidence (`Lab` ·
   `Practice` · `Trading`).
10. **Analytical intelligence & real-phone sign-off.** Strategy Lab holdout,
   provenance, and ambiguity policies landed in `MM-W7`–`MM-W9`; keep hypothetical,
   practice, and live results strictly unblended, then complete real-phone
   verification of §6.

**Temporarily deprioritized** (do not pull these forward): broker automation
(parked, D-009), additional card variations, additional indicator breadth,
more challenge types, a built-in multimodal AI engine, extensive Strategy
Lab skill libraries, additional major redesigns.

## 4. Subsystem maturity (audit snapshot, 2026-11-24)

Scale: 0 idea · 1 specified · 2 engine implemented · 3 integrated ·
4 verified end-to-end · 5 operational in deployed use.

| Subsystem | Level | Note |
|---|---|---|
| Manual trade journal | 3 | |
| Interactive charts, position boxes, markers | 3 | |
| Yahoo market data retrieval | 3 | |
| Device candle caching | 3 | |
| Permanent server candle archive | 4 | Databento 90,840-bar history + daily `23:00 UTC` cron (`D-015`) + TV webhook (`2edd1ae`) |
| Accounts, classification & workspaces | 3 | Expanding to `trading \| practice \| lab` + read/write split (`docs/30`, `MM-W10`) |
| Per-account fixed R (`$300`) | 4 | Consumers migrated & verified across surfaces (`MM-W7` `cross-surface-truth`) |
| Playbook editor, versions & binder | 4 | Immutable version history (`RM-I1`); adding 3-tier `Lab \| Practice \| Trading` evidence (`AS-8`) |
| Playbook Lab | 3 | Integrated; scoping & 3-tier comparison in `MM-W10` |
| Planning sessions & after-session review | 3 | Adding `account_id` + `practice_session_id` scoping (`AS-6`) |
| Dedicated daily reviews | 4 | In Supabase + `/api/v1` + full-indicator charts (`dd2a98f`) |
| Mood system | 3 | Scoping trade-linked stats via `filterToAccountView` (`AS-1`) |
| Account guardrails & skill challenges | 4 | Split in `MM-W7` (`RM-H1`, `RM-H2` planned no-trade days) |
| Review drills | 3 | Sealed right-edge + 1/3/7d misses; `RM-G1` ground-truth rule open |
| Discretionary calls & prompts | 2 | Pure models + storage; UI gated on `OD-52` |
| Trade Cards, Playbook Cards & Day Cards | 3 | Shared frame + Shield default (`OD-46a`); scoping in `AS-1` |
| Supabase persistence adapter | 4 | Live on `showmob-dev` with OCC, quarantine & storage-persist |
| Auth & agent keys | 4 | Hashed, revocable `mmk_` tokens + audit columns |
| Agent CRUD & read-model API | 4 | `/session`, `/review-queue`, `/vocabulary`, `/checks/trade`, `Idempotency-Key`, `"by agent"` UI chips |
| Strategy Lab | 3 | Workspace, holdout splits, provenance & ambiguity live (`MM-W8`); adding `ResearchProject`s (`AS-7`) |
| Multimodal AI coaching engine | 1 | Deprioritized in favor of external `/api/v1` agents |
| Broker ingestion | 0 | Intentionally parked (`D-009`) |

## 5. Document authority hierarchy

When documents disagree, resolve in this order:

1. **MOGMINE-BLUEPRINT.md** — current state, priorities, R definitions.
2. **DECISIONS.md** — settled architectural/owner decisions (unless §2 or
   this blueprint explicitly supersedes).
3. **AGENTS.md** — how to work safely in this codebase.
4. **ROADMAP.md / BOARD.md / NOTES.md** — feature tracks & `DS-*` design gates,
   active wave work order, and session handoffs.
5. **Numbered specs (docs/01–30), docs/playbook-design/,
   docs/design-2026-11-24/, swarm documents** — design detail. These contain
   superseded material; check dates and this blueprint before implementing
   from them. Known drift examples: package counts of 34 vs 35 vs 36 across
   swarm docs (the machine-readable `swarm-plan.json` has 36); older docs
   describing Supabase as "planned"; older R descriptions requiring a stop.

Large files are grandfathered over the 450-line guideline, but
`TradeDetail.tsx` and `lib/trades.ts` are integration hotspots — prefer
controlled extraction of a responsibility over piling new wiring into them,
and never whole-file-save over another agent's work.

## 6. End-to-end acceptance scenario (11/11 automated in `MM-W9`; real-phone check pending)

Feature percentages mean little until this whole workflow passes:

1. Create an account with fixed 1R — set $300 as the account's risk unit.
2. Prepare a trading session — record bias, levels, a watched playbook.
3. Log a trade through an AI agent — vocabulary, price, time, size, and
   initial stop all validated.
4. Confirm it on the phone — chart and stored record agree.
5. Move the stop — original stop preserved, movement recorded.
6. Close the trade — fills, account R, P&L, and post-entry excursions agree
   on every surface.
7. Edit from another device — simultaneous edits destroy nothing.
8. Complete the daily review — linked to the actual trades and the
   pre-session plan.
9. Export a Trade Card — figures agree with the journal; Shield works.
10. Investigate the playbook — real performance connected to market
    conditions.
11. Recover the journal — records and historical candle evidence restored
    on a fresh device.

## 7. A note on MogMine's database

MogMine migrations were applied to the shared `showmob-dev` Supabase project
with MogMine-prefixed objects and RLS. Prefixes and code rules are not full
isolation — before any move toward additional users, decide whether MogMine
gets its own dedicated Supabase project. The in-process rate limiter is
development-grade only; make it durable before the external API is broadly
accessible.
