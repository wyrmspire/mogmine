# W12 lane F (foundation) handoff

Three per-owner collections: `journal_entries`, `goals`, `memories` (docs/33 §4, updated for the owner's memory decision).

- Types, enums, limits, `parse*` (with reasons) and `sanitize*` live in `lib/journal-entries.ts`, `lib/goals.ts`, `lib/memory.ts`; `RecordRef`/`isRecordRef` in `lib/record-ref.ts`. Over-limit text/lists are refused, not truncated.
- Device stores (hydrate/use/save/archive/backup/restore, background sync): `lib/journal-entries-store.ts`, `lib/goals-store.ts`, `lib/memories-store.ts` over `lib/persistence/collection-store.ts`. UI lanes must call the `hydrate*` function (not wired into AppShell, to avoid cross-lane conflicts). Backup/restore wired in `journal-backup.ts` and `JournalBackupActions.tsx` (restore after accounts).
- Persistence: contract, registry, local (`learning-slots.ts`), Supabase, select, commands parsers.
- Migration `supabase/migrations/20261201072013_mogmine_learning_loop.sql` is UNAPPLIED. Extends `mogmine_replace_rows` allowlist, keeping old tables.
- Agent API: generic `/records/{type}` enabled. Rules in `lib/agent/learning-writes.ts`: server stamps owner, times, `created_by` (journal, goals) and memory `provenance`. Memories: agents write `candidate` or `confirmed` (server sets `confirmed_at`, `confirmed_by:"agent"`; client values ignored); agents cannot edit, un-confirm or archive an entry confirmed by the trader (a confirmed entry without `confirmed_by` reads as trader); refusal says to submit a new entry with `supersedes_id`. Vocabulary gains `learning_loop`. Untrusted-text fields registered.
- House rules NOT changed (version still 2026-11-30.1); the refusal messages and OpenAPI `type` description carry the rules. Lane M may add a rule and bump the version.

Deviations from docs/33: `confirmed_by` added to MemoryEntry; `status` may be confirmed from agents; `created_at`/`updated_at` required in sanitizers (server stamps them for agents); `progress` listed as derived-never-stored for goals.
