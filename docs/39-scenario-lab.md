# 39 — Scenario Lab (design spec, Chris-directed 2026-12-13)

Status: **conceptual design / product direction, not implemented.** No enormous
construction campaign. Thin MVP slice only, pulled by use. Working name:
Scenario Lab. (docs/38 was already the comparative-investigation specimen, so
this spec is docs/39.)

Verified integration state at writing: MogMine main HEAD `c6e3eac`, which has
`3c61f19` (comparative specimen) as ancestor — both changes are in one
ancestry, and Vercel production deployment `dpl_FTYAVC9iBf7uFRku67HGfZUW5MTn`
is READY at `c6e3eac`. Scope fix and specimen are deployed together.

## Purpose

Scenario Lab is the picker evolved: not a market replay simulator, but a
human-agent teaching lab where the agent presents hidden-outcome market
situations, Chris constructs or describes his trade, and the system replays,
critiques, compares alternative mechanics, and learns from his decisions.
The machine learns how to ask the human better questions about price
(active learning, richer than labeling: reasoning, geometry, context,
alternative interpretations).

It is where the ecosystem meets: Picker (presentation + feedback), MogBridge
(terrain/context), MogMech (detection, mechanics, diffs, ML), SVG/MogCraft
(visual vocabulary — see mogmech docs/43), Synthetic Price Lab (controlled
environments), MogMine (persistence, teaching workflow, learning history).
Modes are compositions of the same instruments, not separate apps.

## Modes

| Mode | Question | Purpose |
|---|---|---|
| Open market | What do you see? What would you trade? | Discretionary reading |
| Picker | Which interpretation/setup makes more sense? | Shared-eye judgment (existing) |
| Replay | Decisions as new candles appear | Management under uncertainty |
| Management | You're in a position. What now? | Exit/partial/add judgment |
| Synthetic | Isolate one behavior | Controlled teaching |
| Strategy construction | How would you mechanically approach this? | Strategy extraction |
| Agent challenge | Critique my interpretation | Agent homework / disagreement |
| ML teaching | Uncertain/disagreement examples | Active learning for models |

## Agent homework (active learning queue)

The agent creates its own homework where its mechanical understanding is
incomplete, instead of guessing: structural-significance disagreements,
premarket-before-news positioning, management-lens disagreement, target
selection, unfamiliar price behavior instruments can't describe. Each pack
states its learning objective, why these scenarios, and what decision the
answers will inform. Fewer, varied scenarios; retire packs that stop teaching
(lab way: start small, add data, retire what doesn't need looking at).

## Core invariants

1. **Answer before reveal.** Judgment captured and durably saved before
   outcome is shown. Judgment and outcome are separate evidence; neither
   automatically establishes correctness of the other.
2. **No-trade and wait-for-condition are first-class answers** (no setup,
   too close to news, bad geometry, unclear structure; wait for reclaim /
   retest / break-and-hold / sweep first). Restraint is rewarded, never
   forced-choice. Both/neither/insufficient remain legitimate in picker mode.
3. **Causal honesty.** Multi-timeframe views are causally aligned: forming
   bars shown partial/hollow and labeled with minutes elapsed, HTF lag named,
   levels start at known-at origin, VWAP breaks at session reset, price and
   time axes always visible, entry marker touches its candle or says why not.
   Can't-tell is an answer. A causally dirty lab teaches wrong things.
4. **Geometry, not just opinion.** Capture entry/stop/target (click/drag or
   numeric), order type, trigger condition, premise in Chris's words,
   confidence as a dial, notes verbatim. Agent interpretation stored
   separately from Chris's words.
5. **Private by default.** Scenarios, unrevealed outcomes, journal-shaped
   material, and responses never travel through public JSON publishing.

## UI flow (MVP shape)

Scenario card: session/news context, 2–4 timeframe charts (stacked
full-width, same candle width, roles labeled), honest overlays (session +
weekly VWAP one band set, 200 EMA, scope-explicit PDH/PDL/PDC/ONH/ONL,
volume), price + time axes. Response panel: long / short / wait-for /
no-trade / discuss; trade construction (entry/stop/target drag + numeric,
ticks and points, R readout); premise + notes. Submit autosaves durably
before Next (picker contract); unsynced state explicit with retry.
Batch: themed pack (~10 dial default), progress, resume.
Review page (second pass, agent-generated): your trade + premise; replay
outcome (path, stop/target hit, excursion in data not painted by default);
alternative mechanics diffed (structural vs wick stop, close vs wick
invalidation, fixed vs structural target, frozen vs tracking VWAP, market
vs limit, your trade vs no-trade); discussion of entry/stop/target/timing/
premise weakness; next pack adapted to weak spots or formalizing an emerging
strategy.

## Data objects (sketch, not schema)

- `Scenario`: id, source (historical dev / synthetic / journal-shaped),
  decision_time, timeframes, causally-aligned bars ref, levels with scope +
  known_at + provenance, context (session, news), learning objective,
  generating agent + instrument versions/settings, outcome ref (sealed).
- `ScenarioPack`: id, objective, scenario ids, mode, created_by, status
  (active/dormant/retired).
- `Response`: scenario id, action (long/short/wait/no-trade/discuss),
  geometry (entry/stop/target/order type/trigger), premise + notes verbatim,
  confidence dial, timestamps, durable-save receipt.
- `Reveal/Review`: replay result, alternative-mechanics diffs, agent
  analysis (separate from Chris's words), resolution refs.
- `JudgmentPattern`: longitudinal aggregates (stop placement habits,
  stated-vs-actual trigger consistency, context respect) — hypotheses about
  Chris, shown to him, never silently treated as truth.

Reuse existing persistence where it fits (picker autosave pattern; ShowMob
artifact revisions/feedback if MogCraft integration proves out — see
mogmech docs/43). Investigate before building new stores; shared Supabase
boundary rules apply (mogmine_ objects only).

## Agent workflow

1. Select/generate scenario from a stated learning objective or a genuine
   instrument disagreement; pre-show checklist (market truth / visual truth /
   trader usefulness) before Chris sees it.
2. Present, capture answer before reveal, autosave.
3. Analyze batch: consistency, mechanical alternatives, common mistakes,
   promising patterns; generate review artifact.
4. Regenerate next pack harder / same setup new context / weak-spot
   challenge / strategy formalization. Retire what stops teaching.
5. Feed ML designs: responses are human-judgment data with provenance;
   decision-time features only for prediction, outcomes are labels.

## MVP thin slice (plan only)

Historical scenario card (dev data, outcome hidden) → 2 timeframes (15m
terrain + 5m entry, forming-bar honest) → action + entry/stop/target +
notes → durable submit → reveal + simple review. Then: batch of 10 themed
pack, agent pattern summary, comparative alternatives. Later: management
replay decisions, synthetic variants, adaptive curriculum, agent homework
queue, ML-backed selection, confidence/progress tracking.

Explicitly not now: enormous construction, new repo, live execution, real
journal records (Chris's call), mandatory fields that turn teaching into
homework.


## Filed 2026-12-13
Showmob teaching contract: docs/41-showmob-teaching-contract.md. Astra W47: mogmech/docs/44-astra-review-w47.md (Lab vs Mech policy divergence named there + mech-replay-v2).
