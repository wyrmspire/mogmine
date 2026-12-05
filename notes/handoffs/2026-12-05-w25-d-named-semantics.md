# Wave 25 Lane D — named semantics

Three places where the platform produced a number without naming the basis it rested on
(shakedown 2026-12-04 items 4–5 + minor; audit F02). Each item below states the decision
and the evidence it rests on. The invariant after this lane: no figure without a named basis.

## 1. bracketOutcome's anchor — recorded entry on trades; the simulation stays, named, in the recipe runner

Evidence from the consumers:

- `lib/strategy-lab/runner.ts` calls `measureBracket` DIRECTLY for hypothetical recipe
  trades ("entry at the trigger close, stop and target from the recipe"). There is no
  recorded trade; the trigger close is the definition of the hypothetical fill. The
  simulation anchor is load-bearing here — this is the named consumer the brief asked for.
- The `bracketOutcome` SKILL, by contrast, is only reachable through `executeSkills`,
  which refuses after-entry measures without a closed trade, and the trade evidence
  (`evidenceOf` in `lib/agent/strategy-lab-run.ts`) always carries the recorded
  `entry_price` when the record has one. In that context the skill presented a stop and
  target read from the record next to an entry simulated from the trigger close — the
  shakedown's trade 15: anchor 7400 vs recorded 7397.75, every figure off, nothing labeled.

Decision: follow the stopPath precedent inside the skill; leave the engine's simulation
semantics untouched for the runner.

- `lib/strategy-lab/skills/measure.ts`:
  - `Bracket` gains `entryPrice?: number | null`. `measureBracket` measures from it when
    supplied (rounded to the grid exactly as stopPath rounds the recorded price) and
    refuses a non-positive one by name. `BracketResult` now returns `entryPrice` and
    `entryBasis: "recorded" | "trigger-close"` — the anchor is named on every result,
    including the runner's (the runner ignores the new fields; its numbers are unchanged).
  - The skill wrapper (v1.1.0) passes `ctx.entryPrice` through and, when `ctx.entryMs` is
    present, measures from the bar CONTAINING the recorded entry time (stopPath's entry-bar
    convention), so the entry bar's own range is never measured. Without a recorded price
    the trigger close anchors and the result carries a note saying so in plain terms.
  - New outputs `entryPrice` and `entryBasis` sit next to the figures they describe.
- Observed sibling, NOT changed (out of this lane's named scope): `levelReach` also
  derives its geometry from the trigger close on trade runs. Its outputs are reachability
  booleans rather than money figures, so the F02 harm does not arise in the same form;
  aligning it is a deliberate follow-up decision, not a drive-by.

Tests (`strategy-lab-measure.test.ts`, +3): a trade whose recorded fill (99.75) sits inside
the bar after the trigger bar (close 100) — the entry bar's own high reaches the target and
must not count; the outcome exits two bars later with pnl 1.25 / riskMultiple 1.25 measured
from 99.75, `entryBasis "recorded"` (the old code exited in the entry bar at pnl 1.00). The
fallback test pins `entryBasis "trigger-close"` + the naming note when no recorded price is
supplied. A direct `measureBracket` test pins both bases and the non-positive-anchor refusal.

## 2. adrExtension vs /levels — two doctrines, now both named; the skill's output carries its standard

The doctrines, from the code:

- /levels (docs/12 LV-04, OD-35): ADR from 14 prior sessions, each counted only if complete
  through its close; anything missing withholds all four bands by name.
- adrExtension (`lib/strategy-lab/skills/regime.ts`): a session is usable at ≥50% of its
  expected bars (`MIN_SESSION_COVERAGE`), unusable sessions are skipped in favour of older
  ones, the lookback is a tunable 5–20 (default 10) with a floor of 5 usable sessions.

Aligning the skill to the levels standard would break its design: the `sessions` parameter
and the 5-session floor are deliberate research-surface choices (SL-16a), and its ADR is a
*distance yardstick* (extension in ADR units), not the published band set. The shakedown's
Dec 3 case is therefore not a bug in either surface — it is two standards silently
disagreeing. Decision: name the skill's standard where its numbers appear.

- `regime.ts`: `MIN_SESSION_COVERAGE`'s comment now states both doctrines and the contrast.
  adrExtension (v1.1.0) outputs `adr` and `adrSessions` (mirroring rangeRegime, which
  already reported both) and attaches a note to every result naming its standard — usable
  at ≥50% coverage, skip-and-substitute, N sessions used — and stating plainly that it is
  looser than the /levels standard, so it can report an ADR where /levels withholds one.
  The meta description says the same. Numbers are unchanged.
- Named, not changed: rangeRegime and trendRegime share the same cache and doctrine; they
  did not gain the note in this lane (adrExtension was the shakedown item). Extending the
  same naming to them is a small follow-up.

Tests (`strategy-lab-regime.test.ts`, +3, one pin updated): the note's presence and content
on a normal run; a prior session at 58% coverage (800/1380 bars, 20-pt range) counted in
the ADR ((20 + 5×10)/6, `adrSessions` 6) — a session the /levels standard would withhold
over; a session at 43% coverage with a 100-pt range skipped-and-substituted (ADR stays 10
on the six complete priors). The batch-2 metadata pin now expects adrExtension at 1.1.0,
with the reason in a comment.

## 3. Mood scores — refused by name at the write boundary; never clamped

Evidence: the API write path runs through `COLLECTION_PARSERS` in
`lib/commands/journal-commands.ts`, where mood_records delegated to
`sanitizeMoodRecords` — a STORAGE sanitizer whose own contract is "bad rows are dropped,
never repaired by guessing", yet which clamps every score into [0, 1] via `clampScore`.
That is how the shakedown's 7/8/6 were silently stored as 1/1/1. No client depends on
clamping at this boundary: the in-app client constructs records through `userMoodRecord`
from bounded UI input (drags/taps on the mood shape), so its values are in range by
construction; the clamp only ever fired on API-sent values — exactly the sends that must
be refused or stored verbatim.

Decision (the brief's preferred branch): reject at the API boundary with a named error,
following the existing dedicated-parser pattern (`balanceCheckParser`, `planParser`, the
prefs range check).

- `journal-commands.ts`: a `moodRecordParser` now fronts mood_records on create AND
  update. Every non-null score must be a finite number in [0, 1], else the write fails
  `invalid` with e.g. `Mood score for "confidence" must be a number between 0 and 1
  (got 7). Scores are stored as sent or refused, never clamped.` — and nothing is written.
- Deliberately untouched: `sanitizeMoodRecords`' clamp on the storage READ path (legacy
  rows and backups are read leniently rather than dropped whole over one spoke) and
  `userMoodRecord`'s construction-time clamp (bounded UI geometry). Both are named here
  so the remaining clamps are known and scoped, not silent.

Tests (`journal-commands.test.ts`, +4): out-of-range create refused by name with nothing
written; non-numeric score refused by name; bounds (0, 1) and a null spoke stored exactly
as sent; an out-of-range update refused with the stored record kept.

## Files and results

Production: `lib/strategy-lab/skills/measure.ts`, `lib/strategy-lab/skills/regime.ts`,
`lib/commands/journal-commands.ts`. Tests: `strategy-lab-measure.test.ts`,
`strategy-lab-regime.test.ts`, `journal-commands.test.ts`. No BOARD/NOTES/DECISIONS edits.

Targeted results: measure + regime + journal-commands suites 75/75; skills-execute,
all strategy-lab suites, mood + mood-store-sync + journal-commands-local-adapter 448/448;
agent-* suites 190/190. `tsc --noEmit` clean; `git diff --check` clean.

File length: `lib/strategy-lab/skills/measure.ts` grows 469 → 511. It was already over
the 450 target before this lane; the growth is the F02 fix itself (anchor plumbing, the
two naming outputs, and the convention comments that state the two anchors). Splitting
the measures file is a separate refactor and out of this lane's scope.
