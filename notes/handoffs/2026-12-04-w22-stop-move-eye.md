# Wave 22 — The stop-move eye (handoff)

Lead: implementing agent, Wave 22. Branch `wave-22-stop-eye`, off main `c4a54a2` (Wave 21).
Status: implemented, targeted tests + typecheck green, PR open. NOT merged — the
coordinator runs the authoritative gate.

## What landed

One new Strategy Lab measure, **stopPath (M4)** (`lib/strategy-lab/skills/stop-path.ts`,
415 lines): given a closed trade and its candles, it reconstructs the stop path as epochs —
initial stop → each recorded stop move → exit — and reports per epoch and in total: the
working stop and its source, closest approach to that stop and when, threat episodes
(bars within a stated `threatPoints` threshold, default 2 pts) and their duration, the
breakeven cross (first recorded move at/past the entry, a record event), and MFE/MAE.
Flat totals ride in `values`; per-epoch detail rides in `notes`, the family's channel for
variable-length narrative.

Honesty, Wave 19 shape:
- Missing / zero / negative initial stop → refused by name ("Missing stop price: stopPath
  requires a positive stop price."), read from raw params, never defaulted — the `stopFrom`
  pattern from measure.ts, plus the family geometry refusal (stop behind the entry, on grid).
- Zero recorded moves is NOT a refusal: facts are reported against the initial stop and the
  gap is named in words. A move at the exit opens a terminal epoch with nothing measured
  against it, also named ("The last recorded move sits at the exit; the path before it ran
  on the earlier stop by default, not by observation.").
- The hard rule holds: no move is ever inferred, invented or backfilled. Between recorded
  points the working stop is the last recorded stop by default, and the notes say so.
- Skill-level honesty fields: `barsUsed` / `barsExpected` (same-session gaps counted and
  named), `measuredThrough`. Serving provider stays where Wave 19 put it — the skills-run
  envelope's merged provenance; per-result `inputs` carry bars_used / data_cutoff.

## Design decision the brief did not dictate (flagged for the coordinator)

stopPath RECONSTRUCTS the recorded trade; the sibling measures SIMULATE from a trigger.
It therefore anchors the way `excursions()` (lib/trades.ts) does for recorded trades:
on the trade's **recorded entry price**, with the bar **containing** the recorded entry
time as the entry bar (excluded from measurement — the fill happened inside it, and which
part of its range preceded the fill is unknowable at 1-minute resolution).

This was forced by evidence, not preference. Trade A's recorded entry (7137) sits inside
the 13:55 news bar (O 7085.75 / H 7156 / C 7148.75); the trigger-close convention anchors
on the 13:54 close (7085.5), 34 points past the recorded stop, so the family geometry
refuses A outright — the same refusal bracketOutcome gives A today (audit Finding 02).
Under the trigger-close anchor, A's at-exit move could never surface and B's MFE reads
+48.25 on a 12.25-pt fill-risk instead of the recorded +3R story. To carry the record
through: `TradeEvidence` gains `entryPrice`, `SkillContext` gains `entryMs` / `entryPrice`
(trade runs only, additive and optional — no sibling's behavior changes), and
`evidenceOf` populates them from the record. Without a recorded entry in context, the
skill falls back to the trigger close, so direct/unit use is unchanged.

Conventions kept from the family: integer-tick comparisons; MFE ≥ 0 / MAE ≤ 0 measured
from the entry; a recorded move applies from the first measured bar that opens at or
after its recorded time; a move at or before the entry bar's close folds into the
opening epoch. Visibility stays the family's: bars closed by the exit only — so a stop
touch inside the bar that opens at the exit time is outside the measured window and the
report says what it measured through, rather than claiming the touch (see trade B).

## Wiring (all additive)

- `lib/strategy-lab/skills/stop-path.ts` — new: pure `measureStopPath` + the skill.
- `lib/strategy-lab/types.ts` — `LabStopMove`; `SkillContext.stopMoves` / `entryMs` / `entryPrice`.
- `lib/strategy-lab/execute.ts` — `TradeEvidence.stopMoves` / `entryPrice`; ctx wiring.
- `lib/agent/strategy-lab-run.ts` — `evidenceOf` supplies stop moves (via
  `sanitizeStopMoves`) and the recorded entry price.
- `lib/strategy-lab/registry.ts` — stopPath registered (24 skills); canonical comment updated.
- `lib/agent/openapi-skills-run.ts` — stopPath named among the after-entry measures.
- Tests: `lib/__tests__/strategy-lab-stop-path.test.ts` (15 tests: both directions,
  missing/zero/negative stop refusal, geometry refusal, no-moves naming, multi-move path,
  breakeven cross, move at exit, threat-episode runs, stop touched/through, coverage
  refusal, gap honesty, move-at-entry fold, recorded-entry/news-bar anchoring, execute
  integration incl. no-trade and no-stop paths); the registry pin in
  `strategy-lab-batch2-integration.test.ts` updated 23 → 24.
- #185a holds: `server-import-graph` green; no new imports reach any store module
  (the only new cross-module import is `sanitizeStopMoves` from lib/trades.ts, which
  strategy-lab-run.ts already imported from).
- File-length: `check:file-length` exits 0; no touched file is over target
  (stop-path.ts 415; execute.ts 207 → 213; types.ts 368 → 377; strategy-lab-run.ts 207 → 209).

## Acceptance — the three real 2026-11-23 trades

Method, stated plainly: the production `executeSkills` path was run locally on pop
against each trade's recorded values (fetched via `GET /records/trades/{id}`) and the
archive's real 1m bars for its window (via `GET /candles`, provider `databento_archive`,
complete coverage, no gaps). Not a live POST — production verification (skills list +
diagnostics build) is the coordinator's post-merge step.

**Trade A** (long, entry 7137 @13:55Z, initial stop 7119.5, one move {7260 @14:30Z} = exit):
2 epochs. Epoch 1: initial stop in force 34 bars, closest approach 18.50 pts (13:57Z),
MFE +141.75 / MAE 0.00, never threatened. Epoch 2: "recorded move #1 at 14:30:00Z set the
stop to 7260.00 — no bars followed it inside the trade, so nothing is measured against
this stop." Breakeven cross = that at-exit move. The single at-exit move surfaces as
exactly that, with the pre-exit path named as the initial stop by default.

**Trade B** (short, entry 7268 @16:32Z, initial stop 7283, no moves recorded):
1 epoch, 110 bars. MFE +45.50 pts on the recorded 15-pt risk = +3.03R — the run — then
MAE −11.75 and the −1R close at the stop on the record. Closest measured approach
3.25 pts at 18:23Z (measuredThrough); the touching bar opens at the exit time and is
outside the visibility rule, so the skill reports the approach, not a touch it cannot
see. Zero recorded moves is named in the notes, not refused.

**Trade C** (long, entry 7263 @20:13Z, initial stop 7251, no moves recorded):
1 epoch, 41 bars. MFE +21.50 / MAE −11.25 on a 12-pt risk; closest approach 0.75 pts at
20:52Z, threatened 3 bars in 2 episodes; the stop was never touched — consistent with
Chris's own note that it could have scratched at zero.

## Targeted verification (lead-run; the full gate is the coordinator's)

- `strategy-lab-stop-path` + `strategy-lab-measure` + `skills-execute` +
  `server-import-graph`: 67/67 pass.
- Neighbors (`strategy-lab-agent-api`, `strategy-lab-core`, `strategy-lab-recipe-run`,
  `strategy-lab-batch2-integration`, `trade-excursions`, `agent-candles-and-check`,
  `strategy-lab-ambiguous-stop`, `strategy-lab-results-ui`): 106/106 pass after the
  23 → 24 registry pin update.
- `npm run typecheck` clean. `npm run check:file-length` exit 0.

## Named follow-ups (not absorbed)

Excursion-definition labeling (unchanged, still open) · PDC/floor-pivot settlement
inputs (Wave 21's follow-up) · whether the recipe runner should ever supply recorded
trade facts to measures (it cannot today; stopPath refuses there and says why).
