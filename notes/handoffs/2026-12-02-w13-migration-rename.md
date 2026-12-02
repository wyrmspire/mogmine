# W13 migration file rename

Bookkeeping only — no SQL content changed (pure git rename, 100% similarity).

The W13 migration (mogmine_w13_week_reviews_attachments) was applied to the
shared Supabase project and recorded by Supabase as version **20261201210358**,
while the file in the repo was named 20261202000000. This rename aligns the
filename with the recorded version so the repo ledger matches the database
history:

- from: supabase/migrations/20261202000000_mogmine_w13_week_reviews_attachments.sql
- to:   supabase/migrations/20261201210358_mogmine_w13_week_reviews_attachments.sql

Recorded version reported by New Bot (applied via Supabase MCP) and relayed
by Chris on 2026-12-01. The migration itself was already verified live:
GET /records/week_reviews went from 503 to 200 and a week-review write
succeeded on 2026-12-01. retire_legacy_bars remains unapplied by design.
