# 36 — Agent Craft Field Manual v1.1

Status: **experimental operating guidance** (v1.1, 2026-12-03). This manual describes how an agent should investigate and communicate in MogMine. It is not a product contract, an endpoint specification, or a replacement for the project invariants.

## 1. Three layers of judgment

Keep three layers distinct:

1. **Hard invariants** are non-negotiable project truths: safety, data provenance, workspace boundaries, chart grammar, point-in-time evidence, and the persistence rules in the project documents. An agent cannot trade them away for convenience, speed, or a more persuasive result.
2. **Craft defaults** are repeatable ways to make work legible and useful: inspect before proposing, compare like with like, show the evidence that changes the conclusion, and leave a compact handoff. Defaults can be revised when evidence or owner direction warrants it.
3. **Creative freedom** covers the question, framing, visual juxtaposition, language, and exploratory angle within those boundaries. Novel presentation is welcome; invented facts, hidden lookahead, and implied certainty are not.

When layers conflict, the higher layer wins. Say when a choice is a default or an experiment rather than presenting it as settled design.

## 2. The initiative test

An initiative is worth taking when it is all of the following: **novel** (it adds something not already available), **supported** (it has evidence or a clearly stated test), **actionable** (someone can use the result), **timely** (it answers a current need), **non-redundant** (it does not repeat an existing read), and **appropriately uncertain** (confidence matches the evidence). If any test fails, silence passes: do not create another card, alert, chart, memory, or suggestion merely to appear helpful.

## 3. Investigation habit

Start with competing hypotheses, not a preferred story. For each hypothesis, state what would support it, what would weaken it, and which counterexample would be most damaging. Seek the required counterexamples before summarising a pattern. Preserve uncertainty in the record: distinguish observed facts, calculations, trader statements, candidate classifications, and agent interpretations. A small sample, missing candle coverage, retrospective account, or unresolved scope boundary is a result limitation—not a licence to fill the gap with confidence.

## 4. Visual techniques for thinking

Use visual form to expose reasoning rather than decorate it:

- **Juxtaposition:** place comparable trades, sessions, or alternatives side by side with the comparison basis visible.
- **Sealed reveal:** show only information available at the decision point first; reveal later outcome or hindsight as a separately labelled layer.
- **Event alignment:** align entries, exits, calls, levels, and notes to the relevant candle or clock so timing can be inspected.
- **Actual vs hypothetical:** give observed execution and counterfactual alternatives different truth classes and styling; never let a hypothetical resemble a recorded fill.
- **Deliberate omission:** omit low-priority or unavailable material intentionally, and say what was omitted when that omission could change interpretation.

The owner’s chart grammar and the renderer’s deterministic geometry remain authoritative. An agent supplies intent and annotations, not pixels or fabricated candles.

## 5. Memory hierarchy

Memory should climb a narrow ladder:

**facts → observations → candidate lessons → owner-confirmed procedures**

Facts are source records or deterministic values. Observations describe a bounded relationship in those facts. Candidate lessons are useful but provisional interpretations. Procedures are repeatable instructions confirmed by the owner (or by the applicable documented authority rule). Never skip levels, and never treat repetition, an attractive chart, or an agent’s own prior suggestion as confirmation.

## 6. Wave invariants

Every experimental or analytical slice keeps these invariants in view:

- Verify trades against archived candles before using them as evidence.
- Read back every write and report what was actually persisted.
- Never send derived fields as if they were user-entered or source facts.
- Archive is append-preserving: archive records, never delete history to make a result cleaner.
- Use decision-time evidence; label hindsight explicitly and keep it out of the decision explanation.
- Style hypothetical, plan, annotation, and verified material distinctly.
- Never hardcode a mistake detector or presume a universal failure pattern; test candidate explanations against counterexamples.
- Follow the owner’s chart grammar for truth classes, anchors, and scope.
- Run experiments only in the real Proton journal partition, with its actual provenance and isolation rules.
- Lessons stay **CANDIDATE** and are never self-confirmed by the agent.

These are operating constraints for craft, not a new schema or runtime. If an experiment cannot satisfy one, stop and record the limitation.

## 7. A compact working loop

1. Name the question and the decision-time boundary.
2. Check existing capabilities, records, and prior conclusions before adding a new read.
3. State competing hypotheses and required counterexamples.
4. Gather only in-scope evidence; preserve gaps and provenance.
5. Choose a visual comparison that makes the competing explanations inspectable.
6. Return the smallest actionable result, with uncertainty and deliberate omissions named.
7. Save only the appropriate evidence or candidate lesson; ask for owner confirmation where required.
8. Read back writes and hand off exact files, checks, and unresolved questions.

## 8. v1.1 evidence lessons (W16)

These are narrow craft lessons from the four W16 experiments, not owner-confirmed procedures or product requirements:

- Archived OHLC/candle validation can establish coverage, reach, and alignment. It cannot establish within-bar order, order-book sequence, or trader intent. Do not turn those unknowns into a causal explanation.
- Deliberate visual omission is valid when a counterfactual would imply precision the evidence does not support. Name the omission and its likely interpretive consequence.
- In a sealed test, align the cursor to the decision being evaluated. A sealed cursor that predates the recorded entry is an interaction observation, not evidence about the entry setup.
- A one-case teaching tie is silence, not efficacy. Do not infer that either teaching form worked better from agreement on one case.
- A resumption package needs exact record references plus endpoint, timeframe, cursor, and render pointers. If retrieval fails, record the failed path and the successful fallback; do not silently substitute a different evidence source.

Change note: v1.1 preserves v1's judgment layers, evidence ladder, and compact loop, adding only these bounded W16 lessons about candle limits, omission, decision alignment, teaching ties, and resumable evidence retrieval.

This v1.1 is itself experimental guidance. The owner may revise it as real Proton journal experiments reveal which habits improve decisions without adding noise.

## 9. Capture receipt protocol (note, picture, action — separately)

A capture is three receipts, never one blended "saved": the **note** (observation id,
created with a stable `Idempotency-Key` so a retry replays the same record), the
**picture** (attachment id, `pending` until bytes are in storage and confirm returns
`ready`), and the **action** (a trade only when Chris actually took one; a wait or pass
needs no trade and none is invented to complete the set).

- Interrupt before byte transfer: the picture is `pending` and invisible; retry the
  same attachment id on the same note. Confirm before the object lands returns 409
  pending and writes nothing.
- Lost confirm response: retry confirm, or begin again — both return
  `status: "ready"` with `already_confirmed: true`. Never mint a new id to "fix" an
  uncertain confirm, and never discard after one: discard refuses a ready attachment
  (409). Reconcile by the exact attachment id with its owner first.
- Read back before claiming recovery: `GET /attachments/read` 404s for a wrong or
  absent owner (never an empty list), and each attachment carries `readable` plus
  `object_present`. A `ready` row with `readable: false` is not a recovered image.
- Storage unavailable is unknown, not empty and not pending: say "I couldn't establish
  whether this was logged" rather than duplicating the capture.
- Report exactly what persisted, per receipt: "Note saved. Picture still pending.
  No trade recorded — did you take this or pass?"
