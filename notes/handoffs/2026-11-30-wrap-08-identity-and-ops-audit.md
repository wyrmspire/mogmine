# Handoff: WRAP-08 — Read-Only Identity, Migration Ledger & Acceptance Audit

- **Branch:** `wrap/08-identity-ops-acceptance-audit` (reconciled in `wrap/mm-w10-wrap-integrated`)
- **Changed Files:**
  - `scripts/check-w10-wrap-acceptance.mjs` (new, 139 lines)
  - `notes/handoffs/2026-11-30-wrap-08-identity-and-ops-audit.md` (this file)

---

## 1. Browser vs API Journal Identity Root-Cause Audit (Code Trace)

### Mechanism
- **Browser Magic Link Auth:** `app/login` and `lib/persistence/supabase-adapter.ts` sign in through Supabase Auth (`@supabase/supabase-js` implicit magic-link flow) and read/write `mogmine_*` rows scoped by RLS `(select auth.uid()) = user_id`.
- **Agent API Token Auth (`/api/v1`):** `lib/agent/server-auth.ts` looks up the hashed `mmk_` token in `mogmine_agent_tokens` (`user_id`), fetches `auth.admin.getUserById(token.user_id)` to get `email`, and mints a short-lived session via `generateLink({ type: "magiclink", email })` + `verifyOtp` so RLS still runs as that user.
- **How a Split Journal Arises:** If two `auth.users` rows exist (for example, different providers/emails/case or an older user record where the `mmk_` token was minted before a newer browser sign-in), `mogmine_agent_tokens.user_id` points to User A while the browser session authenticates as User B. Because every `mogmine_*` table enforces RLS `user_id = (select auth.uid())`, API writes and browser UI reads partition into two completely separate journals.

### Read-Only SQL Verification & Export Runbook for Chris (`showmob-dev`)
> **Read-only audit only.** Strictly scoped to `auth.users` + `mogmine_*` tables. **Never** query or alter `showmob_*` tables, and **never** create un-RLS'd tables in `public`.

```sql
-- 1. Inventory MogMine user_ids and emails (read-only)
SELECT u.id AS user_id, u.email, u.created_at, u.last_sign_in_at
FROM auth.users u
WHERE u.id IN (
  SELECT DISTINCT user_id FROM public.mogmine_trades
  UNION SELECT DISTINCT user_id FROM public.mogmine_accounts
  UNION SELECT DISTINCT user_id FROM public.mogmine_agent_tokens
)
ORDER BY u.created_at;

-- 2. Compare record counts per user_id across MogMine tables (read-only)
SELECT 'mogmine_accounts' AS tbl, user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_accounts GROUP BY user_id
UNION ALL
SELECT 'mogmine_trades', user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_trades GROUP BY user_id
UNION ALL
SELECT 'mogmine_plans', user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_plans GROUP BY user_id
UNION ALL
SELECT 'mogmine_daily_reviews', user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_daily_reviews GROUP BY user_id
UNION ALL
SELECT 'mogmine_practice_sessions', user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_practice_sessions GROUP BY user_id
UNION ALL
SELECT 'mogmine_playbooks', user_id, count(*), min(updated_at), max(updated_at) FROM public.mogmine_playbooks GROUP BY user_id
UNION ALL
SELECT 'mogmine_agent_tokens', user_id, count(*), min(created_at), max(last_used_at) FROM public.mogmine_agent_tokens GROUP BY user_id
ORDER BY tbl, user_id;

-- 3. Pre-change read-only JSON export (save output locally before any owner-approved reconciliation)
SELECT jsonb_build_object(
  'exported_at', now(),
  'accounts', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_accounts t),
  'trades', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_trades t),
  'plans', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_plans t),
  'daily_reviews', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_daily_reviews t),
  'practice_sessions', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_practice_sessions t),
  'playbooks', (SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) FROM public.mogmine_playbooks t)
) AS mogmine_full_snapshot;
```

**Rollback path:** Keep the saved JSON snapshot above and use `mogmine_replace_rows` (or per-user backup import) if an approved reconciliation must be reverted. No DB writes or key rotations have been performed; canonical identity remains an owner decision (`ROADMAP.md §5`).

---

## 2. Migration Ledger & Ops Truth Audit (`WRAP-2`)

- **Repo vs. Reported Live Migration:** Repo has `supabase/migrations/20261130131500_mogmine_daily_reviews_practice_scope.sql` (PR #317), sidework `b787aec` had `20261130120000_...`, and the intake ledger reports live version `20261130135238`. **Not verified live from this container** (no Supabase CLI or DB credentials mounted here). Once confirmed via read-only `SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;` on `showmob-dev`, rename `20261130131500_mogmine_daily_reviews_practice_scope.sql` to `20261130135238_mogmine_daily_reviews_practice_scope.sql`.
- **Legacy Bars Retirement:** `supabase/migrations/20261130051600_retire_legacy_bars_table.sql` remains untouched and unapplied.
- **Vercel TradingView Secret:** `TRADINGVIEW_WEBHOOK_SECRET` in Vercel was **not** checked from this container (requires Vercel dashboard/CLI confirmation separately).
- **Codex Usage Postmortem (`9e6537f`):** Confirmed present on `origin/docs/codebase-audit-roadmap` (`9e6537f`, +34 lines in `AGENTS.md`) and **absent from `main` (`35f3378`)** — ready to cherry-pick during `WRAP-4` coordination closure.

---

## 3. Reusable Acceptance Check Script
- `scripts/check-w10-wrap-acceptance.mjs` (139 lines, `node --check` clean) verifies desktop (`1280×800`) and mobile (`390×844`) for HTTP status, zero horizontal overflow, zero console/page errors, workspace switcher, and Playbooks/Practice/Lab views.
