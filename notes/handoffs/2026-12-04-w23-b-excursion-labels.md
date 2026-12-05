# Wave 23 Lane B — Excursion-definition labeling

Implemented by the Lane B coordinator (the assigned Grok CLI hit its account
usage cap before making any change; verified with a minimal probe prompt,
same error). Branch: wave-23/b-excursion-labels. No merge — coordinator-in-chief gates.

## The defect

Two excursion definitions coexisted with no label where their outputs meet
(flagged since Wave 17; named in the Wave 19 review as the one residual issue
deserving particular attention):

- `excursions()` (lib/trades.ts) seeds the MAE/MFE range from the recorded
  entry price only.
- `observeTrade()` (lib/trade-bar-validation.ts) seeds it from the trade's
  fill prices.

Both return the same `Excursions` shape ({ maePrice, mfePrice, coverage }),
and cross-surface tests asserted the two outputs were *identical objects* —
the same term silently describing two calculations.

## The change (additive only — neither calculation's math changed)

- `lib/trades.ts`: new `ExcursionBasis = "entry" | "all_fills"` type and a
  required `basis` field on `Excursions`. `excursionsFromBars` (the sole
  constructor) takes `basis` as a required parameter, so any future producer
  must declare its definition. `excursions()` passes `"entry"`. The fold
  itself is untouched: same seeds, same bars, same extrema.
- `lib/trade-bar-validation.ts`: the `observeTrade` call site passes
  `"all_fills"`. Precision note: the label names the seed set each call site
  hands the shared fold — `[entry_price]` vs the full fill-price list.
- `lib/agent/trade-excursions.ts`: the `?include=excursions` payload gains
  `basis`, taken from `measured.basis` (always `"entry"` on this read —
  truthful by construction, not a hard-coded literal).
- `lib/agent/openapi.ts`: the include-param description now lists `basis`
  and defines both values, including where `all_fills` occurs
  (`ObservedTrade.excursions`).

Naming follows the codebase: `basis` is the existing discriminator name in
validation findings (e.g. `basis: "inferred"`); the values are a lowercase
string union like `ExcursionCoverage`.

## Surface inventory

| Surface | Verdict |
| --- | --- |
| `Excursions` object (both producers) | Labeled — `basis` is required and set at construction |
| Trade read `?include=excursions` payload | Labeled — `basis` field added |
| `ObservedTrade.excursions` + consumers (trade-marks BracketMark coverage, client readouts) | Labeled — the label rides the object they already consume |
| OpenAPI include-param documentation | Labeled — field listed, both values defined |
| POST /checks/trade response | Accounted — emits findings + `hold_coverage` only, no excursion values; nothing to label |
| Strategy Lab measures (measure.ts bracket skills, stop-path.ts) | Accounted — they compute their own MFE/MAE (simulation / epoch reconstruction), consume neither definition, and their outputs are namespaced by skill id |
| In-app readouts (TradeDetail, RStrip, TradeDetailSecondaryDisclosure) | Accounted — all consume `excursions()` (entry); the object now carries `basis`. No new visible text added (owner's little-text chart grammar); the label is present in the data every readout holds |
| lib/exit-efficiency.ts | Accounted — consumes excursion points as plain numbers from callers; emits no `Excursions` object |
| lib/data-notes.ts | Accounted — prose mention only |

## Tests

Targeted run (9 files, 100 tests): all pass. Typecheck clean.
check:file-length exit 0 (lib/agent/openapi.ts 463 → 465 lines — already over
the 450 target before this wave, +2 for the basis prose, cf. the identical
note in the W21 handoff; lib/trades.ts is a pre-existing large core file,
+14 lines for the type, field, and docs).

Pins added/updated:
- `excursions()` output carries `basis: "entry"` (session-coverage pin +
  honest-box literal).
- `observeTrade` output carries `basis: "all_fills"` (trade-observer golden
  table + literals, post-entry literal).
- The `?include=excursions` API payload carries `basis: "entry"` (all six
  computed-payload deepEquals in trade-excursions.test.ts).
- Cross-definition comparisons (cross-surface-truth, post-entry,
  blueprint-acceptance-e2e) no longer assert object identity between the two
  definitions: they compare the values via an `excursionValues` projection
  (or a basis-normalized spread) and pin each side's basis explicitly —
  including the BF-2 test, whose whole-object equality was the silent
  equivalence this wave removes.

## Explicitly unchanged

Either calculation's math; every existing field name and shape (the change
is one added field); BOARD.md / NOTES.md / DECISIONS.md untouched; the #185a
import-graph invariant holds (server-import-graph suite green; the only new
import is a type from lib/trades.ts into lib/agent/trade-excursions.ts).
