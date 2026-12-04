# Wave 19 — evidence honesty, round two

Governing principle (owner's words, adopting the Waves 16–18 audit assessment): MogMine must
never present an assumption as established evidence. Three fixes, one class sweep, nothing else.
No new skills or endpoints, no chart layout work, no memory architecture, no investigation
infrastructure, no new agent restrictions.

## 1. Missing stop refusal (measure.ts)

`STOP_PARAM` declared `default: 0`, and both measure skills read the stop through `withDefaults`,
so a caller (or a trade) with no stop was evaluated against a stop at price zero. For a long that
passed the geometry check — the bracket silently ran with effectively no stop. For a short it
refused with a misleading geometry message. This was the exact twin of the missing-target bug
fixed in #338, one parameter over.

- New `stopFrom(params, skill)` reads the stop from the caller's **raw** params (before defaults)
  and refuses missing / zero / negative with `Missing stop price: <skill> requires a positive
  stop price.` — the #338 target shape, reason `bad-params`.
- `bracketFrom` uses it; `measureBracket` gained the same guard at the pure-function layer (a
  direct call with stop 0 refuses, as a direct call with target 0 already did); `levelReach`
  uses it in both `preflight` and `compute`. A stop on the wrong side of entry still refuses via
  the existing geometry check, now reached only with a real stop in hand.
- Trade-mode consequence, intended: a closed trade with no recorded stop (`initial_stop_price`
  and `stop_loss_price` both null) now gets a refusal from bracketOutcome/levelReach instead of
  a number computed against zero. `execute.ts` already left the param absent in that case.
- Tests (strategy-lab-measure.test.ts): missing / zero / negative stops refused in preflight and
  compute for both skills, both directions; wrong-side stops refused for both skills, both
  directions; direct `measureBracket` zero-stop refusal; valid-stop controls still evaluate.

## 2. Strategy Lab provenance (strategy-lab-run.ts, candles.ts)

The skills-run response reported `provenance.provider` from the configured loader's name
(`(options.loader ?? defaultCandleLoader()).provider.name`) — the W17 excursions defect, one
pathway over. The configured provider is Yahoo; most historical windows are actually served by
the Databento archive or a merge of both.

- `loadBars` now collects `load.value.provider` from every per-session load (the actual string,
  including merged `databento_archive+yahoo` forms) and the response reports
  `mergeProviderNames(providers)`: merged names split, duplicates dropped, order preserved.
- New shared helper `mergeProviderNames` in `lib/agent/candles.ts`. The configured loader name
  remains only as the zero-loads fallback, mirroring `loadAgentCandles`' own future-window
  convention (no bars were fetched from anyone).
- Tests (skills-execute.test.ts): upstream-only run names `yahoo_finance` (true, because it
  supplied the bars); archive-only run names `databento_archive` despite the loader being
  configured for Yahoo; a mixed window (archive head + upstream tail on the trade session)
  names `databento_archive+yahoo_finance`.

## 3. Excursion measurement provenance (trade-excursions.ts, openapi.ts)

The audit's reproducibility gap: a computed excursions result could not say exactly what was
measured, so two reads (an open trade later, a Practice trade after the cursor advanced) could
differ with no way to tell why.

- Computed results now carry `measured_through` (ISO close of the last bar actually used),
  `bars_used` (inside bars handed to the measurement), `bars_expected` (the loaded candle set's
  own expected count for the window), and `replay_cursor` when a linked Practice pass's cursor
  bounded the request. The `unavailable` shape is unchanged.
- `recordIncludeParam` in `lib/agent/openapi.ts` documents the new fields.
- Tests (trade-excursions.test.ts): the existing deep-equal expectations now assert the new
  fields on complete coverage (4/4, through the exit bar's close), partial coverage (3 used of
  4 expected), an open trade (3/3 through the last closed bar), and both Practice-clamped cases
  (2/2, through the cursor, `replay_cursor` reported).

## 4. The class sweep (required deliverable)

Every analytical pathway audited for the two recurring classes: **(a)** silent defaults standing
in for missing evidence, **(b)** configured-vs-actual provenance.

### Fixed in this wave

- (a) measure.ts stop default 0 → refusal (item 1).
- (b) skills-run provenance → actual providers (item 2).
- (b) **Context-card provenance** (`lib/agent/strategy-lab.ts`, found by the sweep): the context
  endpoint loaded candles per session through `loadAgentCandles` and then reported
  `deps.loader.provider.name` — the same defect as item 2, second site. Fixed the same way
  (providers collected per session, merged); test in strategy-lab-agent-api.test.ts asserts an
  archive-fed card names `databento_archive`, not the configured Yahoo.

### Checked, already honest (no change)

- (a) measure.ts target: refused since #338 at both the param layer and in `measureBracket`.
  Its ParamSpec (like the stop's) still declares `default: 0`, but after this wave no code path
  consumes a declared default for either evidence price — both are read from raw params first.
- (a) All other skill ParamSpec defaults are method knobs (windows, tolerances, lookbacks,
  slippage, hold/flat times, qty), each bounded and paired with min-valid guards that return
  `unavailable` rather than guessing (e.g. regime/volume session minimums, structureStop's
  refusal when no bar range exists). Side defaults are recipe choices; trade-mode runs fill
  side/stop/target from the trade (`execute.ts`), and a null trade stop now stays absent and
  refuses (item 1) instead of defaulting.
- (a) `initial_stop_price ?? stop_loss_price ?? null` chains (strategy-lab-run evidenceOf,
  stop-facts, chart-svg/trade, r-size): the documented initial-else-working semantics, always
  terminating in `null`, never a fabricated price. `journal-command-helpers` goes further: with
  stop moves present it returns null rather than guessing the entry-time stop.
- (a) Remaining `?? 0` in analytical paths are counters and accumulators (bar frequency maps,
  volume sums, exit/session counts in display rows, header lengths) — none stand in for a price
  or a measurement.
- (b) trade-excursions `source` (W17), the candles endpoint (`formatCandleSet`), the chart
  pipeline manifest and warmup digest (`pipeline.ts`), the levels payload (`lib/agent/levels.ts`,
  including withheld-level reasons instead of invented levels), and both trade-check evidence
  paths all name `loaded.value.provider` (or null when no load happened).
- (b) Inside `candles.ts`, `loader.provider.name` appears only as an ingredient of the actual
  string (merged-name composition, the future-window convention) or as a cache seed that the
  completed load overwrites — never as a response claim by itself.

### Named follow-up (not absorbed)

- **Two excursion definitions, unlabeled.** `lib/trades.ts` `excursions()` seeds from the entry
  price only (the measurement definition, W10–W14 rewrite), while `lib/trade-bar-validation.ts`
  seeds `excursionsFromBars` from all fill prices (the validation definition). Both are
  defensible; nothing labels which definition produced a given number where the two surfaces
  meet. Flagged in W17, still open. Not a silent default and not a provenance mislabel, so it is
  named here rather than changed under this wave's scope.

## Gate

Lead-run on the final branch: **2,375 pass / 0 fail / 1 skipped** (2,376 tests; W18 baseline
2,370 pass, +5 new tests: 3 measure-refusal, 1 skills-run provenance, 1 context provenance —
the excursion field assertions ride the existing deep-equal tests), `npx tsc --noEmit` clean,
`npm run check:file-length` exit 0.

File-length note: `measure.ts` grows 446 → 469 lines, crossing the 450 target. Justification:
the `stopFrom` helper and its guards belong with the two measure skills they serve, and
splitting the measures file mid-wave is a larger, riskier refactor than the honesty fix itself;
the file remains one cohesive unit (bracket walk + its three skill wrappers). `openapi.ts`
was already over target before this wave (458 → 461 for the include-parameter description).
