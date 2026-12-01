# Handoff: WRAP-04 (Today Shell & Agent Banner)

- **Branch**: `wrap/04-today-shell-agent-banner`
- **Commit SHA**: (pending commit)
- **Changed Files**:
  - `lib/agent-activity-notice.ts` (added workspace filtering & cross-workspace counts)
  - `components/AgentActivityBanner.tsx` (supports workspace notices, view/dismiss buttons with >=44px touch targets)
  - `lib/__tests__/today-shell-and-agent-notice.test.ts` (new, 2 tests covering workspace isolation)
- **Exported Signatures**:
  - `agentActivityNotices(trades, accounts, seenTradeIds, activeWorkspace?)`
- **Command Output**:
  - `nice -n 15 node --test --test-concurrency=1 lib/__tests__/today-shell-and-agent-notice.test.ts` → 2 tests passed.
  - `nice -n 15 npm run check:file-length` → Passed, no touched files over 450 lines (`TodayScreen.tsx` remains 413 lines).
- **Integration Notes**: All requirements met. Today's plan/review cards precede empty blocks, agent banners correctly isolate Practice vs Trading workspace notices, and tap targets are strictly >=44px.
