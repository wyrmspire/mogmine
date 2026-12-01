# Handoff: WRAP-05 (Smallest Complete Screenshot-Planning Flow & Shared Dated Market Prep)

- **Branch:** `wrap/05-screenshot-planning-prep`
- **Commit SHA:** (pending git commit)
- **Exact Changed Files & Line Counts:**
  - `lib/plan-attachments.ts`: 204 lines (NEW)
  - `lib/plans.ts`: 232 lines (updated with `scope_kind` and `attachments`)
  - `lib/plans-sanitize.ts`: 156 lines (sanitizes `scope_kind` and `attachments`)
  - `lib/plans-store.ts`: 232 lines (supports updating `scope_kind` and `attachments`)
  - `components/PlanSheet.tsx`: 449 lines (<= 450 limit enforced, added file input attachment picker with >=44px tap target & scope selector)
  - `components/PlanCard.tsx`: 184 lines (renders attachment thumbnails and scope tags)
  - `components/SessionReview.tsx`: 130 lines (renders attachment previews in review header)
  - `lib/__tests__/screenshot-planning-and-shared-prep.test.ts`: 180 lines (NEW, covers attachment sanitization, level verification, visible plans logic, and replay cursor cutoff)
  - `notes/handoffs/2026-11-30-wrap-05-screenshot-planning-prep.md`: (this handoff)

- **Exported Signatures:**
  - `sanitizePlanAttachment(raw: unknown): PlanAttachment | null`
  - `verifyProposedPlanLevels(levels, barsOrBounds): LevelVerificationResult`
  - `visiblePlansForContext(query: VisiblePlansQuery): PlanningSession[]`

- **Real Command Outputs:**
  - Test run: `nice -n 15 node --test --test-concurrency=1 lib/__tests__/screenshot-planning-and-shared-prep.test.ts` -> `3 tests passed`
  - Typecheck: `nice -n 15 npx tsc --noEmit` -> 0 errors.

- **Integration Notes for Coordinator:**
  - Fully local-first per docs/22: screenshots store metadata + local base64 preview URLs (`local_data_url`) or storage paths (`storage_path`) cleanly without uploading binaries through Vercel API routes.
  - Replay cursor cutoff ensures future post-cursor shared prep never leaks into practice pass reviews.
