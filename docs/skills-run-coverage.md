# Skills-run local coverage

`POST /api/v1/strategy-lab/skills/run` adds `inputs.recent_coverage` to each result, including unavailable results. Existing authentication, read scope, skill values and availability rules apply.

The readout counts exact UTC minute slots in the 30 minutes before that skill's cutoff, rounded down to the last whole minute. It supplies `from`, `to`, the unrounded `cutoff`, `minute_slots`, `present_bars`, `missing_bars`, `bars_missing_volume`, `latest_close`, and `last_close_age_ms`. Empty windows return null for latest close and age. Invalid and duplicated bars are quarantined by the existing series builder; off-grid timestamps do not count as minute slots. Zero or unavailable volume counts as missing volume.

Feature and label coverage ends at the decision time. Hindsight measures end at the recorded exit, subject to the existing replay cursor. Future bars cannot improve coverage at either cutoff.

An agent can now distinguish, for example, 30 present afternoon bars from a sparse afternoon window even when both requests lack overnight data. This readout does not decide whether a particular calculation is usable: each skill keeps its own preflight and coverage checks. It does not establish complete-session data, all warm-up requirements, research eligibility, live delivery, or a trading edge. Market closures are not subtracted from the clock window, so missing slots near a halt, weekend, or session break must not automatically be described as a feed failure.

This is an additive explanation on the existing endpoint; no extra API request, feed, persistence, or research run is needed.
