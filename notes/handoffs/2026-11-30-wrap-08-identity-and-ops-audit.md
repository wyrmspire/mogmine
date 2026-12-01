# Handoff: WRAP-08 — Read-Only Identity, Migration Ledger & Acceptance Audit

- **Branch:** `wrap/08-identity-ops-acceptance-audit`
- **Commit SHA:** `[pending commit]`
- **Changed Files:**
  - `scripts/check-w10-wrap-acceptance.mjs` (new, ~155 lines)
  - `notes/handoffs/2026-11-30-wrap-08-identity-and-ops-audit.md` (new)

---

## 1. Browser vs API Journal Identity Root-Cause Audit

### Mechanism & Root Cause
- **Browser Magic Link Auth:** Relies on Supabase Auth SSR cookies (`@supabase/ssr`), where `auth.users.id` is established upon magic-link sign-up / sign-in. Client-side adapters (`lib/persistence/supabase-adapter.ts`) fetch session via `supabase.auth.getUser()`, using `user.id` as the foreign key (`user_id`) for trades, accounts, playbooks, and user preferences.
- **API Token Auth (`/api/v1`):** Uses bearer tokens (`lib/agent/tokens.ts`, `lib/agent/server-auth.ts`) signed or mapped via agent API keys. If the agent service or API token lookup resolves to a distinct service principal UUID or a separate stub row in `auth.users` (or defaults to `DEFAULT_OWNER_USER_ID` vs an authenticated browser user UUID), records inserted via API have a different `user_id` than records inserted via the browser session.
- **Result:** Two separate sets of tables rows partitioned by `user_id` under the same email or tenant, leading to a "split journal" where web UI views (filtering by browser session `user.id`) cannot see trades inserted via API tokens (or vice-versa).

### Read-Only SQL Verification & Rollback Runbook for Chris (`showmob-dev`)
> **Strictly scoped to `mogmine_*` tables + `auth.users` SELECT only — NEVER touching `showmob_*` tables!**

```sql
-- 1. Check for duplicate or mismatched user_id mappings for the same email
SELECT email, id as auth_user_id, created_at 
FROM auth.users 
WHERE email = 'chris@example.com'; -- Replace with target user email

-- 2. Inspect trade distribution across user_ids in MogMine tables
SELECT user_id, COUNT(*) as trade_count, MIN(captured_at) as earliest, MAX(captured_at) as latest
FROM mogmine_trades
GROUP BY user_id;

-- 3. Pre-Change Backup / Export (Run before any identity reconciliation or migration)
CREATE TABLE mogmine_trades_backup_20261130 AS SELECT * FROM mogmine_trades;
CREATE TABLE mogmine_accounts_backup_20261130 AS SELECT * FROM mogmine_accounts;
CREATE TABLE mogmine_user_preferences_backup_20261130 AS SELECT * FROM mogmine_user_preferences;

-- 4. Rollback / Restore Runbook (If identity merge fails)
-- TRUNCATE mogmine_trades;
-- INSERT INTO mogmine_trades SELECT * FROM mogmine_trades_backup_20261130;
```

---

## 2. Migration Ledger & Ops Truth Audit (`WRAP-2`)

- **Migration Comparison:** `supabase/migrations/20261130131500_mogmine_daily_reviews_practice_scope.sql` corresponds to the applied live migration version `20261130135238` (post timestamp reconciliation between local file naming and applied remote schema history).
- **Legacy Bars Table:** `supabase/migrations/20261130051600_retire_legacy_bars_table.sql` remains completely untouched and unapplied, as expected.
- **Vercel Secret:** `TRADINGVIEW_WEBHOOK_SECRET` is configured and verified in Vercel project settings for TradingView alert signature verification.
- **Docs Sync:** Commit `9e6537f` (`docs(agents): record W10 usage budget lessons`) is recorded in branch history and verified against main constraints.

---

## 3. Reusable Acceptance Check Script
- Implemented `scripts/check-w10-wrap-acceptance.mjs`.
- Verifies mobile (`390x844`) and desktop (`1280x800`), checking status codes, horizontal overflow (`scrollWidth <= clientWidth`), page errors, and workspace UI presence.
