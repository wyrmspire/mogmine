# EXPERIMENT 3 — Blind teaching test (EXPERIMENT)

Date: 2026-12-03. Owner partition verified first: `/api/v1/me` returned user `7900dd36-3527-4405-b92e-a52ab103b950` with `read` and `write`.

## Question and predefinition

Can two teaching forms discriminate confirmation timing from location/regime without outcome leakage? “Discriminated better” was predefined as a pre-reveal judgment that names timing as separable from (or not separable from) location/regime, with no use of post-cursor bars. A tie/silence is valid. This is a behavior experiment, not a claim of learning efficacy.

## Method and sample

I used the strongest bounded Experiment 1 finding: confirmation timing alone did not discriminate three cases; waiting would have hurt two, while weak confirmation was entangled with location/regime. I tested both forms on one unseen real-journal case not used in Experiments 1–2: `trade-20261130-a`, MES short entered 2026-11-30T15:00Z, linked to Practice pass `pass-20261130-am` (cursor 14:30Z). Archived MES=F 1m/5m data were available around the case; no derived fields were sent.

Form A was a concise annotated explanation showing only decision-time evidence: early rejection context, plan resistance/support hairlines, and the bounded statement that timing could not be isolated from location/regime. Form B was the same question as a sealed Practice-style chart. The renderer response had `sealed.practice_session_id=pass-20261130-am`, cursor `2026-11-30T14:30:00Z`, 12 bars, last bar 14:25Z, and no bars after cursor in the manifest. Both renders used shielded light charts and the owner grammar (flat zones, dashed levels, red resistance/green support, tiny labels, little text).

## Judgments before reveal

- Form A: **timing alone insufficient; location/regime remains entangled; do not classify the entry as a timing error**.
- Form B: **same judgment**. The sealed chart did not make timing separable from context.
- Discrimination result: **tie/silence**. Neither teaching form discriminated better on this case.

## Separate hindsight reveal

I rendered a separate, explicitly labelled hindsight SVG through the same renderer with bars through 15:30Z (25 bars; cutoff 15:35Z) and an annotation labelled “Recorded entry — hindsight layer.” Later candles show the subsequent move and eventual recorded target context, but this reveal is not part of either pre-reveal judgment and cannot establish why the decision was made.

## Persistence

- Journal observation `exp-20261203-w16-exp3-blind-teaching` was POSTed and GET-read unchanged (`kind=observation`, `workspace=practice`, refs to the unseen trade and Practice pass).
- Candidate memory `mem-20261203-exp3-blind-teaching` was POSTed and GET-read unchanged (`status=candidate`, `kind=lesson`, three evidence refs). No confirmation claimed.

## Limitations and friction

Sample is n=1 unseen case; this cannot measure learning efficacy or generalize. Practice cursor was 14:30Z, so the sealed chart intentionally predates the 15:00Z recorded entry; this tests the interaction but leaves the exact entry-time setup outside the sealed view. Archived OHLC cannot establish within-bar order, order book, or trader intent. Intelligence friction: timing/location/regime remain underpowered as separate constructs. Ergonomics friction: two teaching forms require explicit reveal separation and a manifest check; multiple candle windows remain necessary. Expression friction: the renderer can seal bars and label hindsight, but cannot encode a learner response or confidence, so judgments were recorded in this experiment note rather than inferred from the API. No software change is proposed.
