# Three-bar level interaction for the existing AI API

`GET /api/v1/strategy-lab/skills` discovers `levelInteraction@1`. Run it through the existing authenticated read-scope endpoint:

```json
{
  "symbol": "MES",
  "at": "2026-11-24T15:00:00Z",
  "skills": ["levelInteraction@1"],
  "params": { "levelInteraction@1": { "level": "rth_open" } }
}
```

It gives the companion descriptive market facts for planning and entry-time review: whether each of the latest three completed five-minute bar ranges touched an existing line, where each closed relative to it, whether the latest range is inside/outside/equal to its predecessor, whether its opposite-direction body engulfs the predecessor, and signed close travel in ticks. It also reports raw five-minute volume or null when missing. Touch includes equality; a gap across a line is not contact. Engulfing requires opposite nonzero bodies, containment, and at least one strict boundary. OHLC cannot establish intrabar event order, trader intent, alerts or predictive edge.

The skill uses the existing app LevelBook and its availability time; it does not compute canonical levels or accept an arbitrary caller-created level. Supported keys are `pdh`, `pdl`, `pdc`, `onh`, `onl`, `rth_open`, `or_high`, `or_low`, `or_mid`. Moving VWAP/week extrema are excluded. A level must exist before the first observed five-minute bar starts. Returned `levelPrice`, `levelAvailableAt`, `levelApproximate`, `observedFrom`, and `knownAt` preserve that context. App level definitions have not been certified identical to the Bridge canonical producer.

Three contiguous complete five-minute bars from the same session are required. Missing minute bars, unavailable or too-recent levels, and off-grid prices return unavailable with a reason. No gap is filled, no price is snapped, and no level is applied before birth. The runner's existing decision-time, replay-cursor and stale-data restrictions apply. A currently forming five-minute bucket is excluded; `knownAt` states the last completed bucket's close. Features against a trade remain anchored to entry, not exit.

Price facts survive missing volume. Zero is missing under the existing app candle contract; no relative-volume ratio is supplied because this adapter has no same-clock prior-session baseline. It adopts a bounded subset of Bridge observer draft-1 definitions at fork `3fb594a`, rather than importing the lab, episode engine, findings or frozen research into the app. Account R is not required. Existing auth, journal, memory, accounting and risk behavior is unchanged.

## Matched-input checks and ADR boundary

The integration tests optionally load the pinned Bridge source via `MOGBRIDGE_REFERENCE_ROOT` and compare actual touch, close-location, candle-relation, engulfing, close travel and raw volume outputs on identical bars. A second check compares existing instrument specs, strict tick validation, half-up snapping and ADR14 executable outer-boundary calculations on identical inputs. These checks must run with the pinned source for a cross-repository parity claim; ordinary standalone tests skip them when that source is absent.

The existing app ADR code still emits ADR14 outer and 0.33 inner lines. This is not the newer D-033 canonical ADR7/14 shaded-band representation. Identical outer arithmetic does not establish identical session/feed windows, ADR7 availability or full-precision producer provenance. No account/risk or ADR behavior is changed by this skill.
