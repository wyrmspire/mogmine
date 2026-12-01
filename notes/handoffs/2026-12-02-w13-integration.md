# MM-W13 integration handoff (2026-12-02)

Lead: Claude Opus 5.5. Lanes (Sonnet): T time+progress, C chart truth+eyes, K skills truth, M memory+briefing, D week reviews, A attachments. Lane handoffs: `2026-12-02-w13-*.md`. Plan: docs/34 (owner decisions taken at their recommended defaults, §3).

## What landed
- **P0-1 activity time** — `lib/activity-time.ts` (trade `recorded_at` → pass `started_at` → exit/entry). Journal, Development and State use it. New trades get a server/app-stamped `recorded_at` (agent value ignored).
- **P0-2 honest progress** — Practice reps need an existing, unarchived pass on a Practice account; `playbook_trades` never mixes environments (`practice_count` shown separately).
- **P0-3 chart truth** — warm-up history so VWAP/EMA don't depend on the viewport; `trade_id` charts; canonical level keys; `practice_session_id` cursor clamp; `shield`. **Skills** — Practice cursor boundary, frozen R basis (`r_basis`).
- **P0-4 memory authority** — tiers from docs/34 §3; `confirmation_basis`; disallowed agent confirmations stored as candidates; house rules `2026-12-02.1`.
- **P0-5 week review** — own `week_reviews` collection (id `week-review-<YYYY-Www>`), saves with no week goal; legacy goal reviews show as the initial value.
- **P1-1 nav** — Feed tab → Journal (Journal · Trades); Review tab holds Review · Development · Memory (`components/SectionNav.tsx`); Tune drops those links.
- **P1-2/P1-3 attachments + charts as evidence** — owner-typed attachments (plans, journal entries, daily/week reviews, goals, memories, Playbooks) with delete; `POST /charts/render` with `save` stores SVG + render manifest; `/attachments/{read,upload,delete}`.
- **P1-4 eyes (partial)** — telemetry (px/candle, compression, collisions, dropped labels, off-scale badges) + manifest. **PNG preview not wired** (no rasterizer dependency; hook `rasterize` exists → `preview_unavailable`).
- **P1-5** — plan sheet shows the week focus; briefing goals use the Chicago calendar and computed progress.
- **P1-6/P1-7** — briefing section status (ok/empty/unavailable), scoping, evidence refs, stale procedures, relevance ranking, < 20 KB; "Keep as lesson" on journal entries.

## Needs the owner
1. Apply `supabase/migrations/20261202000000_mogmine_w13_week_reviews_attachments.sql` (Grok paste), then rename to the recorded version. Until then: week reviews save locally only, non-plan attachments and chart saves fail.
2. Signed-in acceptance (docs/34 §4) on desktop and phone.

## Known gaps
- PNG preview (needs a rasterizer such as `@resvg/resvg-js`; owner call on adding a dependency).
- Journal timeline rows don't show attachments (the composer does in edit mode).
- Plan sheet "remove screenshot" still only drops the reference.
- EMA at two windows with different warm-up starts can differ ~1e-6 relative (seed decay).
- "verified_procedure" isn't checked against a real call server-side; kind alone grants it.
- Weekly evidence dates Trading trades by Chicago calendar day (no Globex-evening rollover there).
- P1-8 gallery check not done.

## Gates
Full suite 2280 tests (3 fixed at integration → green), `tsc`, lint (0 errors), file-length, `next build` all pass.
