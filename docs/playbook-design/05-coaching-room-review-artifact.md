# 05 — Coaching room: the smallest review artifact

Status: **design note, proposal only** (Claude, 2026-12-11). No code, no decision closed. The board row it would sit under is MB-70 (proposed); trade-join is MB-59 and the outcome surface is MB-58.

## 1. The question it answers

For one trade, Chris needs to see three things on one screen:

1. **His trade**: what he did.
2. **The playbook version**: what the playbook would have done at the same instant.
3. **The distribution**: what usually happens from states like that one.

It has to show all three without the screen deciding for him which was right. The coaching room is a place to look, not a grader.

## 2. Easel principle: primitives, not a checklist

The artifact is composed from four general primitives. Nothing in it names a setup, a rule or a grade. A playbook is only one source of input, so a new playbook, a drawn alternative or a different stop rule needs no new screen.

| Primitive | What it is | Exists today |
| :-- | :-- | :-- |
| **Decision frame** | One instant `t` (the last completed 1m close at or before entry) and the causal snapshot at `t`: terrain nodes, interactions, ATR, ADR, regional window, structural geometry. Nothing to the right of `t` is drawn in this pane. | MogBridge `decisionSnapshot` (`mogbridge-decision-snapshot-2`); MogMine `ExampleWindow.decision_time` (playbook design v2) |
| **Variant** | `{entry, stop, target?, exit rule?, truth, provenance}`. The trade is one variant with `truth: "verified"`. The playbook version and any drawn alternative are `truth: "hypothetical"` with provenance naming their source. | `ChartPositionInput` with `truth` in `lib/chart-svg/document.ts` (`verified`/`plan`/`hypothetical`/`annotation`) |
| **Path** | The 1m bars after `t`, shown only in a separately labelled hindsight pane. Every variant is evaluated against the **same** path by one pure function: first touch (stop / target / ambiguous same bar), MFE and MAE in that variant's own stop units, and its result. | MogBridge `lib/trade-join` `forwardPath` (MB-59 branch); MogMine `ExampleExecution.excursion` |
| **Distribution** | Forward-path outcomes for decision states that share a set of **match keys** with this one, e.g. node tier, side, interaction stage, regional window, corridor width bucket. Shown as a strip with `n` printed and each variant marked on it. | Outcome surface (MB-58, not merged). Until it lands, the lifecycle and corridor census tables are the nearest population, but they are not keyed per state |

Variants are the key primitive. "His trade vs the playbook" is simply two variants on one frame, and "vs the distribution" is the same variants placed on one strip. Any number of variants can be added later, but the smallest artifact holds three at most.

## 3. The smallest artifact

One card, phone width (390 px), three stacked panes, plus a JSON record behind it.

```
┌ Decision frame · 10/23 09:27 CT · ny_open ────────────────┐
│ chart to t only: terrain nodes, the 3 variants as boxes   │
│ below: nearest node under/over entry, distances in pts    │
│        and ATR(5m) · stage of the interaction at t        │
├ Hindsight · after 09:27 (labelled) ───────────────────────┤
│ same chart continued; per variant: first touch, MFE/MAE   │
│ in its own stop units, result                             │
├ Distribution · n = 143 states like this ──────────────────┤
│ strip of forward outcomes (stop units); ● trade ○ playbook│
│ ◇ structural default; match keys listed, each removable   │
└───────────────────────────────────────────────────────────┘
```

The three variants:

1. **Trade**: the reported entry, stop, target and exit (`truth: verified` only after a fill check; until then, `plan`).
2. **Playbook version**: the same entry instant, with stop and target placed by the playbook's **geometric anchors** (see §5). Without anchors, this variant is absent and says why. It is never guessed from the playbook's text rules.
3. **Structural default**: a stop just beyond the nearest node on the risk side and a target at the first node on the reward side, both taken from the snapshot's `placement`. This is a reference point, not a recommendation. It is labelled that way and exists so the card has a comparison even before any playbook carries anchors.

### What the card never does

- It never writes a grade, a score or "you should have". It shows numbers side by side, and the lesson belongs to Chris (docs/24 §4 already stores one lesson per session, written by him).
- It never puts hindsight into the decision pane. The pane split is the same fact / history / hindsight separation as AGENTS.md §6.5.
- Its model never computes a number (guardrail 11). Every figure comes from code, and any AI text may only point at the numbers.
- It never shows a distribution without `n`. Below a floor (proposal: n < 30) it shows the dots without a strip.
- It never uses $300 account R for geometry. Distances are points or the variant's own stop units, as MogBridge's `structuralGeometry.basis` already states.

## 4. The record behind the card

The card is a rendering of one join record. MogBridge `mogbridge-trade-join-1` (MB-59) already has the sections:

- `reported`: the trade, which is user history.
- `atDecision`: snapshot, location and placement, all causal.
- `hindsight`: path to exit and path to close.
- `playbook` and `outcomeSurface`: slots with explicit `status`, both pending today.

The coaching room adds only two things: a `variants[]` array evaluated by the same `forwardPath`, and the `matchKeys` used for the distribution query. Both are stored, so the same card can be re-rendered later and gives the same answer.

## 5. What has to exist first, and what is Chris's call

| Need | State | Owner |
| :-- | :-- | :-- |
| Decision snapshot at entry | merged (fork `646d3c1`) | — |
| Trade-join record | branch `research/trade-join`, run on 33 Discord-reconstructed trades | MB-59 |
| Outcome surface keyed by decision state | not merged | MB-58 (Tappy queue) |
| Trades from the Proton journal (not the Discord reconstruction) | needs read access from the join's runtime | Chris / Tappy |
| **Playbook geometric anchors**: per playbook, which node role anchors the stop and which anchors the target (e.g. "stop beyond the touched node", "target at the next node in the fade direction") | **does not exist.** MogMine playbook rules are text checklist items | **Chris** |
| What "trade time" anchors the decision instant | OPEN, trade-evidence-exchange spec §9 Q2 | **Chris** |
| Join key between a journal entry and its trade | OPEN, same spec, Q1 | **Chris** |
| Default match keys for "states like this", and the n floor | proposal here: tier + side + stage + regional window; n ≥ 30 | Chris to accept or change |

**Order of build once unblocked:**
1. A variants evaluator in the trade-join package. It is pure and tested on fixtures.
2. A card renderer through the existing chart SVG with `truth` classes, using no new chart grammar.
3. The distribution strip, once MB-58 lands.

Step 1 does not need MB-58 or the playbook anchors.

## 6. Why this is the smallest

- With fewer than three variants, the card loses either the playbook or the neutral comparison.
- Without the hindsight pane, the trade cannot be compared with anything.
- Without the distribution, every comparison is a single anecdote.

Anything more (multiple decision instants, stop-move replay, a session of trades) can be built by repeating the same primitives, and the existing `sessionReview` (docs/24 §4) is the natural place to list the cards.
