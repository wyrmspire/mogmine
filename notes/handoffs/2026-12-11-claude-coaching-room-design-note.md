# Handoff — Coaching room: smallest review artifact (design note)

- **Lane:** Claude Lane 3, MogBridge night 2026-12-10/11. Proposed board ID MB-70 (MogBridge board; see the docs-repo handoff `2026-12-11-claude-board-verification.md`).
- **Branch:** `design/coaching-room-review-artifact` from `main` `1dbd5e3`.
- **Files:** `docs/playbook-design/05-coaching-room-review-artifact.md` (new), this handoff. No code, no spec edits, no DECISIONS edit.

## Summary

The smallest artifact is one phone-width card with three panes: decision frame, hindsight, distribution. It carries at most three **variants**: the trade, the playbook version and a labelled structural default. All three are evaluated against one path by one pure function. It is built from four primitives (decision frame, variant, path, distribution), which already exist or are partly built: MogBridge `decisionSnapshot`, the MB-59 trade-join `forwardPath`, and MogMine chart-svg `truth` classes. It contains no checklist, grade or model-computed number.

## Blocked on Chris

- **Playbook geometric anchors.** For each playbook, which node role anchors the stop and which anchors the target. Today's rules are text. Without anchors there is no honest "playbook version" of a trade, so the card shows the variant as absent rather than guess one.
- **Trade-evidence-exchange spec §9 Q1/Q2.** Q1 is the journal↔trade join key; Q2 is what "trade time" means.
- **Match-key defaults and the n floor** for the distribution. The note proposes tier + side + stage + window, with n ≥ 30.

## Depends on

- MB-58 outcome surface: needed for the distribution pane only.
- MB-59 trade-join: the record schema the card renders.
