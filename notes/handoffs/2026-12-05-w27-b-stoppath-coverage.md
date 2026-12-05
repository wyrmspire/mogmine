# Wave 27 Lane B — stopPath coverage verification (both questions CONFIRMED, both fixed)

Branch `wave-27/b-stoppath` off main `b02bafb`. A verify-first lane for the owner's
code-review questions about the `stopPath` Strategy Lab skill (stop-path reconstruction).
Both suspected behaviours reproduced with synthetic fixtures before any fix; both were
real; both are fixed minimally, in the skill's own honesty idiom (count it, name it in
the notes, never dress it up). Skill version 1.0.0 → 1.1.0 (new output value).

## Q1 — bars missing at the END of the measurement window

**Verdict: CONFIRMED (before the fix).** The measurement window's intended end is the
trade's exit: `executeSkills` builds the measure series from bars closed by
`trade.exitMs` (`lib/strategy-lab/execute.ts`). But `measureStopPath` was never told the
expected end — `SkillContext` carried `entryMs`/`entryPrice` but no exit — so when the
supplied bars stopped early, the shortfall was silently absorbed:

- `barsExpected` counted only interior same-session gaps between the first and last
  present bars; the missing tail was not counted anywhere.
- No note named it. The report stated `stopTouched: false`, episode counts and closest
  approach flatly, as if measured to the exit. (`measuredThrough` and the run's
  `inputs.data_cutoff` existed as raw values, but nothing flagged the gap between them
  and the exit.)

Reproduction (pre-fix): trade entry T0+1m, exit T0+10m, bars supplied only through
T0+5m → `status: ok`, `barsUsed: 3`, `barsExpected: 3`, `stopTouched: false`, no note
about the five unmeasured minutes.

**Fix.** The expected end now flows to the skill, and the shortfall is a reported fact:

- `SkillContext.exitMs` (types.ts, trade runs only, beside `entryMs`/`entryPrice`);
  `execute.ts` passes `trade.exitMs` into the context; the stopPath wrapper forwards it
  as `StopPathRequest.expectedEndMs`. It is used only to name a shortfall — it never
  extends or truncates the measurement.
- The report gains `barsMissingAtEnd` (whole bar slots between the last measured bar's
  close and the last bar that could have closed by the exit) and `expectedEndMs`; the
  skill exposes `barsMissingAtEnd` as an output value.
- When `barsMissingAtEnd > 0`, the notes say so in words: "The bars supplied end at
  {measuredThrough}, N bars before the trade's exit at {exit}: the tail of the trade is
  unmeasured, and every figure above — including whether the stop was touched — covers
  the bars present only."

## Q2 — can a gap join two separate threat episodes into one?

**Verdict: CONFIRMED (before the fix).** The measurement loop iterates over present
bars only. An epoch's threat `run` was reset solely by a present, non-threatened bar;
missing bars were counted (`barsExpected`) but never broke the run. Two threatened bars
with unobserved minutes between them were therefore reported as one continuous episode,
and `longestThreatBars` spanned the gap.

Reproduction (pre-fix): threatened bar at minute 1, minutes 2–3 missing, threatened bar
at minute 4 → `threatEpisodes: 1`, `longestThreatBars: 2`.

**Fix.** In the loop, any time discontinuity between consecutive present bars
(`time[k] - prevOpen > BAR_MS`) now resets the active epoch's `run` before the new bar
is measured: what price did inside the gap is unobserved, so the threatened bars on the
two sides are separate episodes. The interior missing count stays same-session only, as
before (a session break is a scheduled close, not lost data); the run break applies to
any unobserved interval. Post-fix the reproduction reads `threatEpisodes: 2`,
`longestThreatBars: 1`; a run of 2 before a gap keeps its length and the bar after the
gap starts a new episode.

## Files changed

- `lib/strategy-lab/skills/stop-path.ts` — gap breaks the threat run; trailing-shortfall
  accounting (`barsMissingAtEnd`, `expectedEndMs`), the tail note, `barsMissingAtEnd`
  output, version 1.1.0. 455 lines: over the 450 target, `check:file-length` exits 0;
  the growth is the shortfall accounting and its note, kept inside the measure rather
  than spread into the shared executor beyond the one-line context pass-through.
- `lib/strategy-lab/types.ts` — `SkillContext.exitMs` (optional, additive; no other
  skill reads or is affected by it).
- `lib/strategy-lab/execute.ts` — one line: pass `trade.exitMs` into the skill context.
- `lib/__tests__/strategy-lab-stop-path.test.ts` — five new tests: gap breaks a run
  (two shapes), tail shortfall counted/named at the measure level and end-to-end
  through `executeSkills`, and the no-shortfall/no-expected-end controls.

## Targeted results

- `strategy-lab-stop-path.test.ts`: 20/20 (15 existing, unchanged expectations, + 5 new).
- Strategy Lab family + `skills-execute` + `cross-surface-truth` +
  `blueprint-acceptance-e2e` + `strategy-lab-agent-api`: 424/424.
- `agent-openapi` + `agent-openapi-schemas` + stop-move suites
  (`trade-observer`, `entry-stop-moves`, `stop-moves`, `untimed-stop-moves`): 89/89.
- `npm run typecheck`: exit 0. `npm run check:file-length`: exit 0.
- Full gate is the coordinator-in-chief's, per lane discipline. Not merged.
