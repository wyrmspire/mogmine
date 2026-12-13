# 38 — Comparative investigation specimen: MogMine consuming MogMech structured results

Lane 3, 2026-12-13. Implements docs/37 priorities 2, 4, and 5 in miniature:
one read-only comparative investigation on a trade-shaped **synthetic/dev**
specimen, consumed by MogMine as a structured JSON contract — not scalar
skill outputs — with settings and evidence preserved. No real journal trade
is touched; that step needs its own authorization.

## The specimen

`fixtures/investigations/synthetic-long-reclaim.json`
(`mogmine.investigation.v1`): a synthetic MES 5m long, entry 7000, stop
6985 (15 pts), decision 2026-06-15 09:30 CT. The tape is authored, not
market data. Results were produced by actually running MogMech at commit
`8d68e08c9c6079cd4545a8bccb4ed07c8986f431` —
`premise.track_premise`, `exit_lenses.compare_exit_lenses`,
`level_contact.observe_level_contact`,
`target_structure.select_target_at_structure` — on the bars preserved in
the document, so the investigation is reproducible from the fixture alone.

What the same tape shows, comparatively:

- **Premise** develops forming → entered → expansion → deterioration →
  invalidated (transition sequence, not a final-state scalar).
- **Exit lenses**: the statistical/momentum lens exits bar 19 (close 7005,
  momentum decayed with giveback) while the structural lens stays in until
  invalidation is breached on close at bar 25 (close 6983). Diff kind
  `moved_earlier`, bar delta −6, divergence interval bars 19–24
  (statistical out, structural still in). Neither lens is declared better.
- **Level contact** at invalidation 6985 from above: an impulse wick
  through (bar 24, close back above) is kept distinct from acceptance
  (two consecutive closes beyond, episode outcome `accepted` bar 26),
  with approach velocity, wick/close penetration, and dwell as data.
- **Target obstacles**: PDH 7018 is selected (1.2R, frozen level) under an
  explicit eligibility dial (`PDH`, `week_high`); the swing high at 7006
  (0.4R) is disclosed as an obstacle in path with its exclusion reason,
  never silently dropped.

## The contract (`lib/investigation.ts`)

`parseInvestigation` validates and **refuses, never repairs**:

- `specimen_kind` must be `synthetic_dev`, `read_only` true, and
  `journal_ref` null — a real-journal document is rejected outright.
- **Decision-time picture truthfulness**: every picture bar must close by
  decision time and every picture level must be known by then; after-entry
  bars live only in `observation`, labelled `after_entry_hindsight`.
  `renderDecisionPictureSvg` paints only the picture: pre-decision
  candles, position box behind them (entry→target / entry→stop),
  hairline-dashed levels with tiny left labels, obstacle in amber,
  instrument/timeframe/decision label, and no excursion readouts.
- **Settings/evidence preserved**: premise, exit-lens, contact, and target
  dials, the producer repo/commit/modules, the tape description, and
  conclusions are required fields — an investigation without them is
  refused, so a result can always be re-read and rerun as-run.
- **No verdict**: `verdict` / `better_lens` / `winner` / `win_rate` /
  P&L fields anywhere in the document are refused. Observation only;
  judgment stays with the trader (Chris's both-lenses rule).
- Structured results are required shapes: premise transitions, both
  lenses plus divergence intervals, contact episodes, and a disclosed
  (possibly empty) obstacle list. `cant_tell` reasons travel through
  `summarizeInvestigation` instead of being dropped.

`summarizeInvestigation` renders the comparison in plain trader words:
what each lens did, where they diverged, contact outcome, target and
obstacles, and any can't-tell.

## Boundaries / next pull

- This is a consumer + specimen, not a new registry, executor surface, or
  UI. The Strategy Lab scalar executor is untouched; this contract sits
  beside it for investigation-shaped results (docs/37 priority 2).
- Real-journal investigations, persistence of investigations, and any
  screen are future work pulled by use — and the journal step is Chris's
  call, not implied by this specimen.
- Regeneration: rerun the four MogMech modules above at the pinned commit
  on the fixture's picture + observation bars with `settings` as dials;
  results must match the fixture.
