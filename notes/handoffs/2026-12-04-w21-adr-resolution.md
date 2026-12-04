# Wave 21 — ADR resolution (handoff)

Lead: implementing agent, Wave 21. Branch `wave-21-adr`, off main `3127356` (Wave 20).
Status: implemented, targeted tests + typecheck green, PR open. NOT merged — the
coordinator runs the authoritative gate.

## Root cause (from evidence, not speculation)

The ADR vocabulary was complete and the math was correct; the input was never produced.

- `computeLevelsFromInputs` (lib/levels.ts) builds the ADR bands only when
  `inputs.adr` carries a value or a 14-session history, anchored at the Globex open
  (docs/12 LV-04: ADR = SMA(prior-day High, 14) − SMA(prior-day Low, 14)).
- `extractSessionInputsFromCandles` (lib/levels.ts) passed a caller-supplied `adr`
  straight through and never derived one from candles.
- Neither production caller supplied it. `buildAgentLevels` (lib/agent/levels.ts) —
  the producer behind both GET /levels and the chart renderer's `defaultResolveLevels` —
  loaded only the prior session, today-to-cutoff, and the earlier week days. It never
  loaded the 14 prior sessions LV-04 requires. `tradeLevelReport` (lib/chart-levels.ts)
  has the same omission on the client chart path.
- The silence was structural: `missingCandleLevels` (lib/chart-levels.ts) diffs only
  `CANDLE_LEVELS`; ADR (like PDC and the pivots) is excluded by design ("Settlement,
  pivots and ADR need other inputs"), so the bands appeared in neither `computed` nor
  `withheld`. In the render path, `levelsFromPayload` (lib/chart-svg/resolve.ts) then
  misreported a canonical key as `Unknown level key "adr_high"` with a bare
  available-keys list.
- The brief's `level_keys` question is a red herring for the root cause: naming
  `adr_high` in a render request did trigger resolution — the payload simply never
  contained ADR. Production proof (pre-fix): GET /levels for 2026-11-23 at as_of
  14:31Z and 21:59Z returned exactly the 11 candle levels and `withheld: []`.

## The fix

- **lib/levels.ts** — `extractSessionInputsFromCandles` now derives the ADR history
  from its own candle index when no ADR input is injected: for each of the 14 prior
  regular sessions (new exported `adrHistoryDates` / `ADR_HISTORY_LENGTH`, the same
  walk `calculateAdrValue` reads), the session window is read and its range counts
  only when coverage is complete through the session close (OD-35). The derived
  history feeds `inputs.adr`; an injected `adr` still wins. The returned coverage
  record gains an `adr` summary (sessions expected/complete, bars expected/present).
- **lib/agent/levels.ts** — `buildAgentLevels` loads the 14 history sessions
  (fault-tolerant: a failed load leaves that session out instead of failing the
  read) and adds their bars to the extraction set only — VWAP/EMA/session-so-far
  still read the original bars. Because the history windows overlap the prior
  session and earlier week days, the combined set is deduped by bar time first
  (the session index reads a duplicated timestamp as corrupt; first copy wins).
  ADR bands report coverage under a new window name, `prior 14 sessions`.
- **lib/level-withheld.ts** — new `adrWithheld()` + `AdrCoverage`: when the history
  is incomplete, all four bands are named withheld (`no-bars` when nothing loaded,
  `gaps` with the missing-bar count otherwise, window `prior 14 sessions`).
  `withheldText` words the ADR window provider-neutrally (the archive serves it,
  not only Yahoo).
- **lib/chart-svg/resolve.ts** — a withheld canonical key now refuses with the
  level's name and the reason: `Level "adr_high" (ADR High) is withheld at this
  time: gaps in the prior 14 sessions window (N bars missing).`
- **lib/agent/openapi.ts** — the /levels description now states ADR is computed
  from the 14 prior sessions and withheld by name when the history is incomplete;
  PDC/pivots remain documented as not computed (no settlement input).

No agent-computed ADR is injected anywhere: the bands come from archived bars
through LV-1, or they are withheld by name. No migrations, endpoints, or skills.

## Class check (canonical keys that silently never resolve)

- **PDC + floor pivots (`pdc`, `pp`, `r1`, `s1`, `r2`, `s2`) — same defect class,
  NOT fixed here.** They need `prior_session.settle` from a `SettlementQuote`;
  no production caller supplies one. Per docs/12 the settlement comes from
  Yahoo's `1d` close (D-009), and the agent candle loader serves only
  1m/5m/15m — producing it needs a daily-bar path that does not exist yet.
  Named follow-up: "settlement input for LV-1 (PDC + pivots)".
- **Interactive trade chart (client path)** — `tradeLevelReport` never loads the
  14-session history either, so ADR bands do not draw there and are not named
  withheld on that surface (its withheld list is candle-levels-only by design).
  The extraction now derives ADR whenever the bars are present, so the gap is
  purely that surface's loading. Named follow-up, separate lane.
- Everything else in the LV-1 vocabulary was verified resolving in production
  for 2026-11-23: pdh, pdl, rth_open, rth_high, rth_low, rth_close, globex_open,
  onh, onl, week_high, week_low.
- The two excursion definitions remain unlabeled where their surfaces meet —
  untouched, still the standing follow-up (not trivially small from here).

## Decisions the brief didn't dictate

1. Derivation lives in `extractSessionInputsFromCandles`, not the endpoint, so
   any caller that supplies the bars gets ADR (and the coverage record that
   names its absence). The endpoint only had to load more bars.
2. History loads are fault-tolerant (like the earlier-week loads): one dead
   session degrades ADR to a named withholding instead of 503ing the whole
   levels read. Prior/today loads still throw, as before.
3. Dedupe at assembly in `buildAgentLevels`, not in the extractor: the
   duplicate-nulling index is a deliberate integrity guard for a single series
   and stays strict.
4. ADR history loads are 1m, matching the payload's provenance timeframe,
   rather than fewer 15m loads that would need their own provenance story.

## File length (§6.12)

`npm run check:file-length` exits 0. Files changed: lib/levels.ts 261→298,
lib/agent/levels.ts 404→426, lib/level-withheld.ts 115→145,
lib/chart-svg/resolve.ts 121 (line-neutral), lib/agent/openapi.ts 461→463 —
openapi.ts was already over the 450 target before this wave; the +2 is a
documentation-string correction inside the /levels operation (the old text
stated this defect as intended behavior). Splitting the OpenAPI assembly is
unrelated surgery and is not bundled here.

## Tests (lead-run; the coordinator's full gate is authoritative)

New: extract derivation resolves bands at the Globex open ±ADR/2 (inner
±0.33·ADR/2) from raw candles, and one missing bar in one history session
leaves the average uncomputed (levels.test.ts); payload-level resolution,
gappy-history withholding (reason/window/missing_bars), no-history
withholding, and the render refusal naming ADR High (agent-levels.test.ts);
adrWithheld units + withheldText (level-withheld.test.ts). Updated contracts:
two call-list tests and the Thursday week-loading count now include the 14
history loads (their original invariants are unchanged).

Targeted runs, all green: levels, agent-levels, level-withheld, chart-levels,
archive-levels-and-excursion-truth, week-levels-loading (47); chart-svg,
chart-svg-w13/w14/w15/w18, chart-svg-grammar, session-levels, level-card,
level-pills, level-hit-test, strategy-lab-levels (125); agent-openapi,
agent-openapi-schemas, chart-svg-w14-c2, server-import-graph (#185a) (29).
`npm run typecheck` clean. Full `npm test` NOT run (coordinator's gate).

## Post-merge verification (for the coordinator)

- Diagnostics build = merge commit.
- GET /levels?symbol=MES&session_date=2026-11-23 at entry as_of
  (2026-11-23T14:31:00Z) and chart-end as_of (2026-11-23T21:59:00Z): computed
  now includes adr_high, adr_low, adr_inner_high, adr_inner_low with coverage
  window "prior 14 sessions", complete true; withheld carries no adr_* entries.
- A render naming level_keys ["adr_high","adr_low"] for that session draws
  the bands from the payload (no agent-injected levels).
- A session whose history the archive does not cover (e.g. before 2026-08-25)
  returns the four bands in withheld with window "prior 14 sessions".
