# Requested-session daily context

`premarketContext@1` selects the artifact for the visible one-minute bar's session and instrument. It uses the existing `America/New_York` Globex session date and that bar's UTC close as a conservative as-of cutoff. Session metadata is checked against the timestamp; an absent, invalid or inconsistent clock is unavailable. Appending later bars cannot advance the selected cutoff.

The existing manifest loader now selects an exact matching session/instrument whose artifact cutoff is not later than that as-of time. Missing sessions, incompatible metadata, ambiguous versions and integrity failures return unavailable details. A November 25 request cannot silently receive the November 24 specimen. `not-known-yet` errors preserve that reason; other artifact failures carry their selection/error code in the unavailable detail.

Research attached to this decision context uses `knowledgeMode: decision-time` at the same as-of cutoff. Present-day retrieval remains a separate explicitly current knowledge mode. Unknown publication time is not proof of historical availability. Matching market observations do not establish that later research was known at that decision.

The returned bundle retains `mode: simulated`; no claim of operational acceptance or live adoption is implied by this local read-only capability. Existing explicit simulated builders and stores remain usable for demonstrations.

`eodReview@1` (1.1.0) now summarises the owner's real session trades when run through the authenticated `skills/run` endpoint, which loads them with `JournalCommands` reads only and supplies them as `sessionTrades`. Without that context the skill stays unavailable; it never substitutes `trades: []`. A successful empty read is a verified empty session, a failed read is a request error, and results are gross R with unknowns kept unknown. The separate simulated review builder is untouched. No journal write, account, risk, persistence, authentication or endpoint-shape change.
