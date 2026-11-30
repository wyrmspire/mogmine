# Handoff — Practice integrity fixes (HR-14 follow-up)

From a sandbox playtest of Practice: four integrity gaps, fixed on `fix/practice-integrity`.

## What changed
1. **Review uniqueness** — new migration `supabase/migrations/20261130131500_mogmine_daily_reviews_practice_scope.sql`
   rebuilds `mogmine_daily_reviews_scope_idx` to `(user_id, session_date, coalesce(account_id,''), coalesce(record->>'practice_session_id',''))`,
   so two passes on the same date+account can each hold a review. **Not applied** — apply via Supabase MCP
   (`apply_migration`) after merge. Mogmine objects only; the shared ShowMob project is untouched.
   The app/command layers already keyed reviews by pass; the live DB index was the only old-scope enforcer.
2. **Explicit `practice_session_id` validated** (`lib/agent/practice-links.ts`): on trade and review writes the
   named pass must exist for the owner, match the record's account, and match the record's session date
   (`sessionDate`, America/New_York per §3b-5); trades also refuse a completed pass. Mismatch → 422 with a
   specific message. The ambiguous-match warning no longer says "or create a session".
3. **Pass link lists stay in sync** — API: `syncPassLinks` after trade/review create, update, remove.
   App: review save sets the pass's `review_id` (DayReviewScreen); trade delete/undo syncs `trade_ids`
   (`syncPassTradeLink` in practice-sessions-store). Create-side trade sync already existed (AddTradeSheet).
4. **Practice page** — the selected account's passes (active, paused, completed) each show reps and R
   (`computePassSummary`), completed passes link to their review scope, and an "Unlinked practice trades"
   card lists that account's practice trades claimed by no pass. A Practice review opened without a pass
   now offers that date's passes instead of dead-ending.

## Verification
- Full suite: 2098 tests, 2097 pass, 0 fail, 1 skipped. Typecheck clean. `next build` green.
- New tests: `lib/__tests__/practice-integrity.test.ts` (migration shape, 422 validation, link sync, summaries).
- One existing test updated (wave10 HR-14): its pass-link trade now creates the pass first, since a
  nonexistent pass is exactly what the new validation refuses.

## Notes / leftovers
- File lengths: `lib/agent/dispatch.ts` 440 → 511 (the HR-14 helpers moved to the new
  `lib/agent/practice-links.ts`; the growth is the validate+sync wiring in each write path).
  `components/TradeDetail.tsx` 674 → 677 (RM-E6 ratchet < 679 still holds).
- App-side review sync writes through the active Practice write account, same pattern as AddTradeSheet;
  a pass on a non-active Practice account syncs on the API path regardless.
- The pre-existing migration `20261130051600_retire_legacy_bars_table.sql` remains unapplied, untouched.
