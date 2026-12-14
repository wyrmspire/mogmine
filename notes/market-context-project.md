# Market context project (noted 2026-12-13)

Chris's idea, for later: research everything going on around each day in the ~10-month MES data set, and give each
drill card its story: the news, the previous day, the previous week.

> "that's half the reason for my trade... i can feel what's up based on previous day if we are fooling or running...
> im not right all the time but there's a little edge in there."

## What it would produce

For each trading day, a short brief:

- **Previous day:** trend, chop or reversal; where it closed in its range; which levels it took and whether they held.
- **Week so far and last week:** direction, range, where price sits in it.
- **Overnight:** what it did with yesterday's high, low and close.
- **Scheduled news:** CPI, jobs, Fed and so on, with the release time.
- **Story:** one or two plain sentences on what the market was focused on, with sources.

The first three come from bars we already have and are on the cards now (`lib/scenario/recap.ts`). The last two need
research and are not started.

## Drill question it unlocks

Before the trade: **fooling or running?** The read is saved with the answer (done). How to score a read is still open. After enough cards we can see when the read
was right, and whether trades taken with it did better. Until then it is Chris's feel, not a result.

## Rules

- A card shows only what was known at its moment. A 9:05 card can't quote a story about how the day ended, and a
  report's number appears only after its release time.
- Keep facts (bars, calendar) apart from the story (someone's interpretation), and keep the source of each.
- Days from 2026-08-31 on are held back for honest testing. Ask Chris before researching or showing them.
