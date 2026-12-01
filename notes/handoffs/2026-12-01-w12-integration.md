# MM-W12 learning loop · integration

Lead: Claude (Opus 5.5), 2026-12-01. Branch `wave/mm-w12-learning-loop`. Workers: 7 Claude Sonnet lanes (F, S, K, P, J, D, M), each in its own worktree; per-lane handoffs `2026-12-01-w12-*.md`. Contract: [docs/33](../../docs/33-capability-audit.md).

## Landed
- **F** `journal_entries`, `goals`, `memories` collections: types/sanitizers, sync, backup/restore, agent `/records/*` with server-stamped provenance; memory confirmation records `confirmed_by` (agents may confirm; trader-confirmed entries are read-only to agents). Migration `20261201120000_mogmine_learning_loop.sql` **unapplied**.
- **J** `/journal` writable (reflection, observation, lesson, check-in, preparation, note; record links); timeline ordered by actual time, workspace by account classification, unassigned kept (RM-P9, RM-P12).
- **D** `/development` month objective + week focus with progress computed from records; weekly review space `/development/week/<YYYY-Www>` (RM-P13, RM-P15 weekly).
- **M** `/memory` review screen; `GET /api/v1/briefing` (RM-P14). HR-15 (read the briefing; keep lessons as memories), house rules `2026-12-01.1`.
- **P** optional plan intentions; screenshots upload to the private bucket, signed-URL display, Practice cutoff (defaults to the pass cursor) (RM-P7).
- **S** `lib/chart-svg/` deterministic SVG renderer + `POST /api/v1/charts/render` (RM-X3/X4 first part).
- **K** `POST /api/v1/strategy-lab/skills/run`: agents execute the 22 registry skills, no lookahead (RM-X7 levels 1–2).
- Lead: OpenAPI wiring, app-wide hydration, Tune links, chart axis/volume polish, lint/guard fixes, docs/32 §7b agentic-charting design.

## Gate (this worktree)
Tests 2233: 2232 pass, 0 fail, 1 skipped · tsc clean · lint 0 errors / 25 warnings · build passes · file length: `lib/agent/openapi-schemas.ts` 452 (plan intentions schema; was 449).

## Not done / risks
- Migration needs applying before journal entries, goals and memories sync to Supabase (they work locally).
- Nothing browser- or phone-verified. Nav placement: new pages are linked from Tune only.
- Trades have no recorded-at stamp, so Practice trades use their pass's time in the journal and progress.
- Briefing computes month/week in UTC, not the owner's zone. Removing a screenshot leaves its object (no delete policy).
