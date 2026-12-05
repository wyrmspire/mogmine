# Wave 26, Lane T1 — Guide/tutorial engine

## What landed

- `lib/prefs-sanitize.ts` adds the persisted `guidesEnabled` preference, defaulting to on and using the existing `mogmine-prefs-v1` sync path.
- `lib/guides/registry.ts` defines the fixed guide contract, validation, and worked guides for `/` and `/state`.
- `lib/guides/progress.ts` stores per-route completion timestamps in `mogmine-guides-v1`; `lib/guides/logic.ts` contains pure gating and navigation helpers.
- `components/GuideOverlay.tsx` is mounted by `AppShell`; it auto-shows once per route, filters missing anchors, highlights and scrolls targets, supports keyboard escape, and handles explicit replay. `GuideReplayButton.tsx` dispatches the replay event.
- Today, PlanCard, and State pages expose the requested anchors and header replay controls. Tune exposes the Guide mode switch. `app/guides.css` provides the fixed mobile/wide card and anchor ring.
- `lib/__tests__/guides.test.ts` covers registry validation, gating, persistence parsing/purity, filtering, and clamping.

## Verification

Commands and results:

- `node --test --test-concurrency=2 lib/__tests__/guides.test.ts lib/__tests__/prefs-sync.test.ts lib/__tests__/tune-prefs.test.ts lib/__tests__/prefs-chart-choices.test.ts` — 4 suites, 4 passed, 0 failed.
- `npm run typecheck` — passed (`tsc --noEmit`).
- `git diff --check` — passed.
- `npm run check:file-length` — could not execute its `spawnSync git` child under this sandbox (`EPERM`). Direct counts for every touched production file were below 450 lines; the largest was `components/TuneScreen.tsx` at 423 lines.

## Judgment calls

The guide card uses `z-index: 90`, above the existing toast (`80`) and below no app surface, and sits above the mobile dock using the existing `--dock-h` token. Route completion is recorded for both Skip and Done, including replay.

## Coordinator note

Codex also updated two existing test fixtures that build full Prefs literals, adding the new guidesEnabled field: lib/__tests__/core.test.ts and lib/__tests__/persistence-local-adapter.test.ts (one line each). Coordinator verification after the Codex run: guides + prefs-sync + tune-prefs + prefs-chart-choices + core + persistence-local-adapter suites 94/94 pass; typecheck exit 0; check:file-length exit 0 (the sandbox EPERM Codex hit did not recur outside it).
