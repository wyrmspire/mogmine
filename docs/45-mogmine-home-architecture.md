# 45 — MogMine home: rooms, library, Experiences, agent inbox (2026-12-13)

Status: **architecture blueprint, Chris-approved direction 2026-12-13 evening.**
Source: relayed reviews Chris read, agreed with, and said proceed on. This files
the direction; it does not implement it, apply any migration, or deploy
anything. Cross-links: docs/39 (Scenario Lab), docs/40 (MogCraft tunnel),
docs/41 (Showmob teaching contract), docs/42 (scenario route prep),
docs/43 (scenario persistence, prepared not applied), docs/44 (CLI/API).
Prototype shell Chris can look at: `docs/design/mogmine-shell-prototype.html`
(single self-contained HTML, illustrative content, no external assets).

One-line version: **MogMine is the home, MogCraft is the canvas, agents furnish
the canvas with Bridge/Mech learning.** MogMine stops being only a journal and
becomes Chris's personal trading development environment. This is an
information-architecture reconsideration, not a total rewrite: renderer, chart
grammar, persistence, account boundaries, and the obsidian/gold identity stay.

## 1. Home, and Today inside it

Today is currently the front door (`components/TodayScreen.tsx`, route `/`).
It becomes the **daily cockpit inside a broader home**:

- **Home** (`/`) answers "where was I, what's waiting for me, where do I go
  next?" — resume meaningful work, not a stats wall. Welcome line, the cockpit
  card (today at a glance, one tap into Today), Continue (unfinished work:
  half-reviewed day, open scenario pack, playbook draft), Agent inbox preview,
  then rooms and library entrances.
- **Today** (cockpit, e.g. `/today`, redirect from old deep links) keeps
  everything TodayScreen does now: plan, decision cockpit, account cards,
  guardrails, day trades, review queue. Nothing is deleted; it gains a parent.
- Rule: home shows **next actions and open threads**, never aggregate vanity
  numbers. Stats live where they are worked with (Review, Development).

## 2. Rooms vs library

**Rooms are working environments** — you go there to do something, state is
session-shaped, records stay inside the room's account boundary.
**The library is shared knowledge** — things that outlive a session and are
read from many rooms.

| | Rooms (work) | Library (knowledge) |
|---|---|---|
| Destinations | Trading, Practice/Training, Strategy Lab/Research, Experiences | Playbooks, Journal, Research/Findings, Development |
| Shape | Session, queue, canvas, in-progress state | Durable records, browsable, citable |
| Records | Trading / Practice / Lab records kept separate, never blended | References room records; does not merge their accounts |
| Agent role | Furnish the room (packs, drills, proposals) | Enrich entries (evidence, examples, corrections) |
| Current routes absorbed | `/`+`/today`, `/practice`, `/drills`, `/challenges`, `/strategy-lab`, `/scenario` | `/playbooks`, `/journal`+`/feed`+`/trades`, `/review`, `/development`, `/memory`, `/state` |

Existing workspace switching (`lib/workspace-state`, `WORKSPACE_HOME`:
trading/practice/lab homes in `AppShell`) is the seed of rooms — it grows from
"which home tab" to "which room am I in", with Experiences added as a fourth
room rather than a tab bolted onto Trading.

## 3. Experiences — the new destination

Experiences is where Chris **judges, practices, and is taught**: picker pairs,
scenario packs, the mechanical playground, teaching sequences. Each experience
is a **composition of MogCraft visual vocabulary** (docs/40, docs/41): agents
compose bounded typed content, the app owns the renderer (`lib/chart-svg`),
nobody ships a private renderer per experience.

**Common experience shell contract** — every experience, whatever its kind,
renders inside the same frame:

1. **Header**: plain title, kind badge, who left it (agent/lane), honest
   capability badge (see §8), session clock where time matters.
2. **Canvas**: MogCraft composition; chart grammar unchanged (opaque zones,
   hairline dashed levels, tiny left labels, candles atop fills).
3. **Answer surface**: choices/geometry/reasoning captured **before** reveal;
   wait / no-trade is first-class, never a missing answer.
4. **Reveal/after-page**: outcome shown for the agent to learn from; Chris gets
   the after-page — his trades beside research ideas and better suggestions.
5. **Exit**: Next autosaves (pick + his exact words + comments) server-side
   where persistence exists; no copy/save homework. Distraction-free: the
   `/scenario` precedent — stepping controls docked at the chart, no chrome
   competing with the canvas.

Studio (the visual workshop for mechanical skills) is being integrated
separately into `mogmech/tools/mogcraft-studio` (Lane A). Experiences consume
what Studio produces; this doc references it and does not duplicate it.

## 4. Agent inbox / outbox

Agents do work Chris never asked to watch; the inbox is how finished work
**arrives for his judgment**, not a task list for him.

- **Outbox (agent side)**: an agent finishes a pack/proposal and leaves it via
  the `mog` CLI / API (docs/44: same commands local-file or API underneath,
  typed JSON, blind future-invariant, sealed reveal, SHA pins,
  expectedRevision/idempotency). Leaving something in the inbox is a publish
  act with provenance: author agent, source data window, capability state.
- **Inbox (Chris side)**: grouped by what is being asked of him, not by agent:
  - **Judgment requested** — picker pairs, scenario packs awaiting his call.
  - **Ready** — finished things to look at (after-pages, drawings, reports).
  - **Training** — drills/experiences queued for practice.
  - **Research proposal** — a finding or idea asking "worth pursuing?"
- **States**: `left → seen → answered/dismissed → archived`. Answering writes
  back through the same contract (answer-before-reveal, revision identity), so
  the agent that left it can read the result without Chris relaying anything.
- **Not tasks**: no due dates, no nagging counts. Attention badges (existing
  `lib/attention-counts`) may show inbox depth; they never turn it into debt.
  Dismissing is a complete, respectable answer and is itself signal.

## 5. Playbooks as living knowledge

A playbook stops being a tag with a description. Each playbook is an
interactive library entry:

- **Overview** — what it is, in Chris's terrain words where he gave them.
- **Examples** — real trades and scenario specimens, good and bad, drawn.
- **Evidence** — what Bridge/Mech actually found, with honesty labels
  (holds / failed / untested), never a win-rate verdict dressed as proof.
- **Training** — experiences that exercise this playbook, one tap away.
- **Agent enrichment**: agents append examples/evidence/corrections through the
  inbox contract; Chris's judgment on them is recorded, not overwritten.
  Original words stay original; interpretation is labeled as interpretation.

## 6. Market context is a surface, not a tab

Levels, VWAP/EMA, settlement, session state — one reusable **market-context
surface** with many consumers: Today cockpit, scenario canvas, playbook
examples, Studio, after-pages. One canonical level set with provenance
(Bridge rule), rendered per consumer's need. Explicitly **not** a new
"Market" tab: context appears where the work is.

## 7. Development = the corrections travel record

Development (`/development`, today under Review in `SectionNav`) becomes the
record of **how understanding changed**, beyond stats. Each correction entry:

1. **Original words** — what Chris said, verbatim, pinned to its window.
2. **Agent interpretation** — what the agent took it to mean, labeled.
3. **Unfamiliar test** — where the interpretation was tried on new tape.
4. **Judgment** — Chris's verdict; what actually changed, or didn't.

Stats may sit beside this; they are not the point. A month with three real
corrections that stuck beats a dashboard of green numbers.

## 8. Honest capability states

Every surface badges what it really is. Current truth, to be kept current:

| Capability | State | Seam / what's owed |
|---|---|---|
| Scenario Drill | **Local-only, file-backed, provisional replay** | Not server-persisted; replay is provisional |
| Scenario persistence (docs/43) | **Migration prepared, NOT applied** | Applying it is an explicit owner call; no `supabase db push` without it |
| CLI/API (docs/44) | Local-file mode + contract filed | Python CLI teaching vocabulary vs Mine TS contract **reconciliation owed** |
| Blind delivery / revision identity | Partial | Gaps: blind-delivery guarantees and revision identity across answer/reveal need closing before inbox answers are fully trustworthy |
| Agent inbox | **This blueprint** | No inbox route yet; arrives via CLI/API contract above |
| Experiences shell | `/scenario` precedent exists | Common shell (§3) not yet extracted across kinds |
| Studio | Lane A integrating into `mogmech/tools/mogcraft-studio` | Reference only here |
| Market context surface | Pieces exist per screen | Not yet one shared surface with provenance |

Badges in the UI use these words ("local-only", "migration prepared"), never
"coming soon" fog.

## 9. Navigation map

**Desktop = workshop**: persistent left sidebar, rooms and library grouped,
inbox visible, wide canvas. **Mobile = one task at a time**: bottom nav,
five slots max, each screen does one thing; experiences go distraction-free.

Desktop sidebar:

```
MogMine            [inbox badge]
Home
─ Rooms ──────────
Trading (Today cockpit)
Practice / Training
Strategy Lab / Research
Experiences
─ Library ────────
Playbooks
Journal
Research / Findings
Development
─ ────────────────
Agent inbox
State · Settings
```

Mobile bottom nav: `Home · Today · Experiences · Inbox · More`
(More opens rooms/library list; one-task screens hide the bar where the
`/scenario` precedent applies.)

## 10. Migration path from current AppShell/TodayScreen

Current truth: `components/AppShell.tsx` renders primary tabs
Today/Journal/Review/Tune with workspace-dependent home (Today/Session/Lab);
`components/SectionNav.tsx` groups Journal⊃{Journal,Trades},
Review⊃{Review,Development,Memory}. Routes already exist for practice,
strategy-lab, playbooks, development, scenario, state, drills, challenges.

What moves where, in thin slices pulled by use (no big-bang):

1. **Home shell**: new `/` home; TodayScreen moves intact to the Trading room
   cockpit. AppShell nav becomes sidebar (desktop) / bottom bar (mobile)
   driven by one nav model; SectionNav groups dissolve into rooms/library.
2. **Experiences destination**: `/scenario` and picker/drills re-home under
   Experiences; extract the common shell (§3) from the scenario precedent.
3. **Inbox**: read-only inbox first (agents leave items via docs/44 contract),
   then answer-back once persistence (docs/43) is applied by owner call.
4. **Playbook pages**: overview/examples/evidence/training sections over the
   existing playbooks store; enrichment arrives through the inbox.
5. **Development**: corrections record (§7) beside existing development stats.
6. **Market context**: extract shared surface as consumers are touched; no
   standalone refactor wave.

**Preserve list** (do not break while moving): obsidian/gold identity; chart
grammar and `lib/chart-svg` as canonical renderer; Trading/Practice/Lab
record separation and account boundaries; existing persistence and sync
(`lib/persistence`), journal data, split-journal intent; attention badges;
`/scenario` distraction-free behavior; answer-before-reveal.

## 11. Open questions for Chris (few, concrete)

1. Mobile bottom five: Home · Today · Experiences · Inbox · More — right five,
   or does Journal earn a slot over one of them?
2. Inbox grouping names: Judgment requested / Ready / Training / Research
   proposal — your words, or rename?
3. When the docs/43 persistence migration is applied (your call), should inbox
   answers become the first server-persisted experience, ahead of picker?
4. Home "Continue" — cap it at three open threads so home stays calm?
