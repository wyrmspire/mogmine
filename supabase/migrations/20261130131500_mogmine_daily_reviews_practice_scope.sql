-- HR-14 follow-up: daily review uniqueness is per (session_date, account_id, practice pass), not per
-- (session_date, account_id) alone (docs/06 rule 5, Q-3). The app and the agent API already scope reviews
-- by practice_session_id (reviewScopeKey in lib/daily-review-sanitize.ts); the unique index from
-- 20261124120000 did not, so a second Practice pass's review for the same date and account hit 23505 and
-- the API answered 409 "This record already exists".
-- MIGRATION NEEDS APPLYING (apply_migration via Supabase MCP). Written by a worker; never applied by a worker.
-- MogMine-only: drops and recreates one mogmine_ index on a mogmine_ table. No table, policy, function,
-- auth setting or other app's object is touched.

drop index public.mogmine_daily_reviews_scope_idx;

-- One review per (session_date, account_id, practice pass) per owner. coalesce makes the null
-- (whole-day / no-pass) scopes unique too, exactly as the record-level reviewScopeKey treats them.
create unique index mogmine_daily_reviews_scope_idx on public.mogmine_daily_reviews (user_id, session_date, coalesce(account_id, ''), coalesce(record->>'practice_session_id', ''));
