# 43 — Scenario persistence: sealed reveal, append-only revisions (Lane B)

Status: **prepared, not applied.** The migration below has NOT been run
against production or the shared `showmob-dev` project, and must not be
(`supabase db push`) without an explicit owner call. No route, no journal
writes, no live data. This is the persistence seam docs/42 named as next:
answer-before-reveal enforced server-side, revisions append-only with
expectedRevision/idempotency (docs/41), private `mogmine_` objects only.

## Pieces

| Piece | Where |
|---|---|
| Migration (prepared) | `supabase/migrations/20261214030000_mogmine_scenario_persistence.sql` |
| Pure contract (canonical JSON/SHA, export validator, revision chain, reveal gate) | `lib/scenario/persistence.ts` |
| Server gate client (RPC → HTTP status mapping, reveal re-pin) | `lib/scenario/server-gate.ts` |
| MogMech runner export fixture (synthetic bars) | `lib/scenario/fixtures/mech-runner-export.json` |
| Tests | `lib/__tests__/scenario-persistence.test.ts` |
| Producer | MogMech `mogmech.runner.export_scenario_records()` / `write_scenario_export()` (blind.json + reveal.json as separate files) |

## Schema shape

- `mogmine_scenarios` — blind card only (`blind` jsonb, `blind_sha256`,
  `decision_id`, `policy_version`, `current_revision`). Owner select/insert;
  no update/delete grant, so `current_revision` moves only inside the RPC.
  Top-level outcome keys are refused by a check constraint; the TS validator
  refuses them recursively.
- `mogmine_scenario_reveals` — sealed outcome. Owner may **insert, never
  select**. The only read path is `mogmine_scenario_reveal()`.
- `mogmine_scenario_revisions` — append-only, hash-chained
  (`payload_sha256` over canonical JSON, `prev_sha256` link, revision 1 has
  null prev). Owner reads; writes only via
  `mogmine_scenario_append_revision()` (security definer, row lock).
  Update trigger refuses edits for every role; deletes are grant-blocked
  for app roles (FK cascade / admin account deletion still works).
- `mogmine_scenario_reveal_log` — one row per gated reveal, with the
  response revision that unlocked it.
- Deliberately **not** in `mogmine_replace_rows`: a restore must never
  delete append-only history or unseal a reveal.

## Contracts

- **Canonical JSON** (shared MogMech ↔ MogMine): keys sorted, no
  whitespace, integral numbers without a decimal point (Python `99.0`
  normalizes to `99`, matching JS), UTF-8. SHA-256 pins are computed by the
  caller; Postgres jsonb text is not the canonical form, so the DB stores
  and chains pins rather than recomputing them. A pin detects later
  tampering/reordering; it does not attest the author.
- **expectedRevision**: appends name the revision they build on. Mismatch →
  SQLSTATE `40001` → HTTP 409 `revision_conflict` with the current revision.
- **Idempotency**: `requestId` is unique per user and checked *before* the
  optimistic lock, so a retry of a landed append replays its original
  revision (`replayed: true`) even with a stale expectedRevision. Same
  requestId with different content → `23505` → 409 `request_id_reused`.
- **Answer-before-reveal**: `mogmine_scenario_reveal()` refuses with
  `42501 answer_required…` (→ 403) until a `kind='response'` revision
  exists. Response actions are first-class per docs/39:
  `long / short / wait / no-trade / discuss` (validated in TS and SQL).
  `lib/scenario/persistence.ts:revealGate()` is the app-side twin so routes
  fail closed before touching the DB.
- **Blind hygiene**: export refuses outcome keys anywhere in the blind
  record and any visible bar ending after `decision_known_at_ms`; the card
  payload (`cardPayload()`) contains blind + pins only. Replay convention
  is named (`policyVersion`, e.g. `mech-replay-v2`), never compared unnamed.

## Local run instructions (scratch DB only)

The VM has no Docker/Postgres, so this migration was syntax-parsed
(pglast, 40 statements) and contract-tested in TS, but **not yet applied to
a live local database** — that check is still owed before any prod apply.
On a machine with Docker:

```sh
cd mogmine
supabase start            # local stack only; never --linked / db push here
supabase db reset         # applies ALL migrations to the local scratch DB
                          # (includes legacy retire etc. — local only!)
```

Smoke the gate as a signed-in allowed user (create one via local Studio
Auth, add their uuid to `mogmine_allowed_users`, then in Studio SQL or
`psql postgresql://postgres:postgres@127.0.0.1:54322/postgres`):

```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', '<user-uuid>', 'role', 'authenticated')::text, true);
set local role authenticated;
insert into public.mogmine_scenarios (id, decision_id, policy_version, blind, blind_sha256)
values ('scn-1', 'dec-1', 'mech-replay-v2',
        '{"decision_id":"dec-1","status":"pass"}', repeat('a', 64));
insert into public.mogmine_scenario_reveals (scenario_id, reveal, reveal_sha256)
values ('scn-1', '{"decision_id":"dec-1","outcome":"traded_target"}', repeat('b', 64));
select * from public.mogmine_scenario_reveals;          -- expect: permission denied
select * from public.mogmine_scenario_reveal('scn-1');   -- expect: answer_required
select * from public.mogmine_scenario_append_revision(
  'scn-1', 0, 'req-1', 'response', '{"action":"no-trade"}', repeat('c', 64));
select * from public.mogmine_scenario_append_revision(   -- retry: replayed = true
  'scn-1', 0, 'req-1', 'response', '{"action":"no-trade"}', repeat('c', 64));
select * from public.mogmine_scenario_reveal('scn-1');   -- now returns the reveal
rollback;
```

Regenerate the fixture from MogMech (synthetic worked example, same bars
as `tests/test_runner_export.py`):

```sh
cd mogmech && PYTHONPATH=src:tests python3 -c "
import json; from test_runner_export import _bundle
from mogmech.runner import export_scenario_records
print(json.dumps(export_scenario_records(_bundle()), sort_keys=True, indent=2))" \
  > ../mogmine/lib/scenario/fixtures/mech-runner-export.json
```

## Explicitly not done

No prod/shared-project apply, no `app/scenario` route or UI, no pack
generation, no journal writes, no TradingView. Next step is the owner's
call: local-apply smoke above, then route assembly per docs/42.
