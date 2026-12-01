# Handoff — practice_sessions create: stamp owner before parse (Tappy wave 2)

**Found live (2026-12-01, production build 819a183):** `POST /records/practice_sessions`
without `user_id` in the body failed 422 ("A Practice session needs an id, a Practice
account, a market date and a cursor time in that session.") — the message never mentions
user_id. The identical body with `user_id` succeeded. Root cause: `create()` parses before
`ownedBy()` stamps the owner, and `sanitizePracticeSession` requires a valid `user_id` in
the row, so the stamp never gets a chance. The store's own create path derives
`user_id` from the account (practice-sessions-store.ts), so only the command/API path bit.

**Fix (lib/commands/journal-commands.ts, create only):** when the collection's contract
ownership is `user_id` and the body omits `user_id`, stamp the caller's owner before
parsing. A present foreign `user_id` still parses and is refused by `ownedBy`
("This record belongs to another owner", forbidden) — unchanged. practice_sessions is the
only collection whose sanitizer requires `user_id` (grep `validId(user_id)`), so no other
collection's behaviour changes.

**Tests (lib/__tests__/journal-commands.test.ts):** +2 — create without user_id succeeds
and stamps the caller; create with a foreign user_id is forbidden. memoryRepos gained a
practice_sessions collection.

**Not in this PR:** `GET /records/week_reviews` returns 503 live ("Could not reach the
journal server") — consistent with migration 20261202000000 (W13 week reviews/attachments)
not yet applied on showmob-dev. That is a migration apply, not a code fix; flagged to the
owner separately. Also observed live and left alone: no MFE/MAE fields on trade reads
(BF-2 is an owner decision), session payloads remain account-scoped while /state carries
the whole-day aggregate (by design).
