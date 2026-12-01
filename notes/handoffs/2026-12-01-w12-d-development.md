# W12 lane D (development + weekly review) handoff

Routes: `/development` (month objective, week focus, history, entry to review) and `/development/week/[week]` (e.g. `/development/week/2026-W49`; `/development/week` redirects to the current week). CSS: `app/development.css`, loaded by `app/development/layout.tsx`. Lead still wires nav, and app-wide hydration (`useDevelopmentData` calls each `hydrate*` itself).

- `lib/development-progress.ts`: pure period math (Chicago days, ISO weeks incl. year boundary, `weekRange`, `shiftWeekId`), `goalProgress` (computed per target, never stored), `goalCompletion`, `weekEvidence` (7 days; each record under one day; Trading and Practice split).
- `lib/development-goals.ts`: pure goal builders (`newGoal`, `changeGoal`, `nextWeekDraft`, `goalsFor`).
- `components/development/*`: screens, goal card/editor/slot/history, week day panels, review notes.

Rules chosen (document if you disagree): Trades have no recorded-at stamp, so a trade linked to a Practice pass counts on the pass's `started_at` Chicago day; an unlinked trade uses `entry_time` (a replayed unlinked Practice trade therefore counts on its historical day, i.e. usually in no current period). `reviewed_sessions` counts `done` reviews by `recorded_at`. `playbook_trades` counts any account unless one is chosen. Weekly review saves into the week goal's `review`; "Next week: focus and plan" is the single `next_focus` field, and the button creates next week's goal prefilled (same parent month). Notes need a week goal to exist first.

Not verified in a browser (tsc and unit tests only). Daily review editing stays on `/review/day/[date]`; the week view only links to it.
Tests: `lib/__tests__/development-progress.test.ts` (9).
