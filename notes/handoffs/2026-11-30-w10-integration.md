# W10 integration · Wave MM-W10 wrap-up

Integrator: Claude (Opus 5.5), 2026-11-30. Branch `docs/codebase-audit-roadmap`. Lanes B1–B7 and B9 merged; B8 not started.
Inputs: Codex's lane records (issues #304–#314, handoffs `2026-11-29-w10-b1…b7.md`) and the engineer review of the W10 diffs.

## What landed

| Engineer item | Status | Where |
| --- | --- | --- |
| P0 Mount workspace navigation; landing restoration | Done | `components/WorkspaceBar.tsx`, `AppShell.tsx`, `lib/workspace-state.ts` (`WORKSPACE_HOME`, `workspaceForPath`) |
| P0 `practice_session_id` through normalization, commands, storage, backup | Done | `lib/trades.ts`, `lib/plans-sanitize.ts`, `lib/journal-backup.ts`, agent write check |
| P0 Review uniqueness per (date, account, pass) | Done | `lib/daily-review-sanitize.ts` `reviewScopeKey`, store, restore, `journal-commands.ts` clash check |
| P0 Register Practice and Lab stores with the persistence adapters | Done | `practice_sessions`, `lab_projects` collections (contract, registry, local + Supabase adapters, commands), background sync, backup/restore |
| P0 Validate account classifications at the API boundary | Done | `classificationProblem` in `journal-command-helpers.ts`; environment fixed on update |
| P1 Agent activity marker distinct from edited notes | Done | `created_by` (`TradeOrigin`) stamped server-side on agent create; updates cannot set or clear it |
| P1 Persist notification acknowledgement | Done | `prefs.agentActivitySeenAt` (synced) |
| P1 Caller integration for scoped stats | Done for Today pre-open and Drill decks; Progress, playbooks, mood and day sheet already pass scope | `TodayScreen.tsx`, `DrillScreen.tsx` |
| P1 Complete B9 | Done (committed, merged, guard-compliant) | `lib/agent/account-scope-params.ts` reads passes via the command layer |
| P1 Complete B8 (three-tier playbook evidence) | **Not started** | next wave |
| P1 Practice-specific simulated guardrails | **Not started** | — |
| P2 Phone navigation, workspace switching, visual consistency | **Not verified in a browser** | — |

Also: the `/practice` page (B5 home + Practice account picker + new-pass form + resume), Add Trade in Practice records to the
resumed pass (trade linked into the session, times default to the pass cursor, no pass → no save), new plans record their
account and pass, Practice day reviews save, Strategy Lab resumes its project through prefs (`StrategyLabRoute.tsx`).

## Decisions made while integrating

- **Whole-day Trading reviews keep unassigned trades and plans.** B6 had dropped every record without an account, which
  would stop day reviews linking any plan made before accounts. Unassigned = legacy Trading, matching the `"real"` view.
  Account and Practice reviews still take linked rows only. B6's test updated accordingly.
- **B1's explicit-empty views stand**: a selection whose accounts are gone stays empty rather than becoming "real".
- **Migration files renamed to the applied versions** (`20261129041303_mogmine_agent_write_safety`,
  `20261129041317_add_tradingview_market_source`) and the unapplied retire-bars migration moved after them
  (`20261130051600`), so `supabase db push` neither re-applies nor rejects out-of-order files. SQL unchanged.

## Database

1. **Applied 2026-11-30** on `showmob-dev`: `20261130051555_mogmine_practice_and_lab_containers` (recorded version;
   the repo file was renamed from `20261129230000` to match). Verified: both tables exist with RLS, policies
   `mogmine_practice_sessions_own` / `mogmine_lab_projects_own`, touch triggers, and `mogmine_replace_rows` allows all
   14 tables. Security advisors list nothing new for `mogmine_`.
2. `20261130051600_retire_legacy_bars_table.sql` is still unapplied (owner has not approved it). Renamed so it sorts
   after the latest applied version.

## Verification (this machine)

- `node --test --test-concurrency=2 "lib/__tests__/*.test.ts"`: 2087 tests, 2086 pass, 0 fail, 1 skipped.
- `npm run typecheck` 0 errors · `npm run lint` 0 errors, 9 warnings (none new) · `npm run build` passes (`/practice` built) ·
  `npm run check:file-length` passes (10 grandfathered files) · `git diff --check` clean.
- New: `lib/__tests__/wave10-integration.test.ts` (11 tests).
- Not done: browser or phone verification of the shell, landing, Practice page and Add Trade practice flow.
