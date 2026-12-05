# Wave 24 Lane B — CME settlement as source of record

Implemented the parser, persistence boundary, resolution chain, provenance payload, trader-stated recording endpoint, proposed migration, OpenAPI documentation, and focused tests for CME settlements. The proposed migration is **not applied**.

## Feed boundary and owner enablement

CME's free official channel is the DataMine Settlements File dataset (`cme.settle.YYYYMMDD.csv`, `.xml`, or `.txt`), published around midnight CT and delivered through DataMine S3/API/SFTP/File Browser behind a CME account and free entitlement. The legacy `cmegroup.com/ftp/settle` and `ftp.cmegroup.com/pub/settle` files were decommissioned on 2024-04-01. CME's website JSON API is IP-blocked from this machine, and CME Data Terms prohibit automated scraping. This lane therefore has a hard STOP on live CME transport: it provides parsing, storage, and resolution only. To enable it, apply the proposed migration, create the CME DataMine account and Settlements entitlement, and provide the approved delivery credentials/file to the ingestion job.

CME's published procedure says MES inherits ES settlement and MNQ inherits NQ settlement. The consumed value is the final CME Clearing settlement for the trade date and lead-month outright. The two docs/12 samples (Nov 10: 7544.25; Nov 11: 7640.50) matched CME and remain prior evidence; this lane changes sourcing, not the definition.

## Decisions and limits

- `POST /api/v1/market/settlements` is a dedicated authenticated write handler, matching `/market/top-up`, so the store never becomes reachable from `lib/agent/handle.ts` and #185a remains intact.
- `GET /api/v1/levels` receives the production store-backed settlement source. `charts/render` remains on the Yahoo fallback because its current resolver callback does not carry a production settlement composition root without widening the render route plumbing.
- The CLI wrapper intentionally stops with the exact missing prerequisites rather than attempting a transport. It was run against `scripts/cme-settlements/README.md` and exited 1 with: `CME ingestion is not enabled: provide a DataMine entitlement and apply the settlement migration first.`
- `2026-11-23` delta is **NOT YET COMPUTABLE**. The official value for trade date 2026-11-20 was not retrievable: the website settlements window is shallow (11/20 and 11/23 returned empty while 12/03 returned Final data), this machine's IP is blocked, and DataMine is gated. The tests prove the mechanism with fixtures only; fixture values must not be presented as the real CME value.

## Verification

Passed:

- `node --test lib/__tests__/cme-settlements.test.ts lib/__tests__/server-import-graph.test.ts` — 2/2 tests passed.
- `node --check scripts/cme-settlements/ingest.mjs` — passed.
- `git diff --check` — passed.
- `lib/agent/levels.ts` is 438 lines.

Blocked by the environment:

- The required targeted suite cannot load because this worktree has no `node_modules`; Node reports `Cannot find package '@supabase/supabase-js'` for the existing agent modules and new store, and `npm run typecheck` reports `tsc: not found`.
- `npm run check:file-length` reaches its file list but exits because its child `git` process is denied `EPERM` by the sandbox. Direct line counting confirms the touched levels file is under the 450-line limit.
- No dependency install was run because `package-lock.json` was unchanged and the repository instructions prohibit installing in that case.
- Commit/push/PR are pending an environment with writable Git metadata and GitHub write approval: `git add` fails before staging because `/home/devpc/mogmine/.git/worktrees/mogmine-w24-b/index.lock` is on a read-only filesystem, and the connected GitHub commit/blob tools require approval while this session's policy is `never`.

## Coordinator verification addendum

Codex run 1 used the CLI's default read-only sandbox and exited with zero changes; run 2 (`--sandbox workspace-write`) implemented the lane in one pass, but its sandbox then blocked test execution (the worktree has no `node_modules` of its own) and commit/push (Git metadata read-only from its sandbox). The coordinator finished verification and landing:

- Symlinked `node_modules` from the main checkout for verification only (removed before commit).
- Fixed one defect: `lib/chart-svg/resolve.ts` read `who.settlementSource` without declaring it — the `defaultResolveLevels` `who` type now carries `settlementSource?: LevelsSettlementSource`. Typecheck is clean after the fix.
- Added the missing acceptance tests: `settlement-resolution.test.ts` (+5 — production source keeps the CME value as an alternative when a stated value wins; the 2026-11-23 fixture proofs that PDC follows the CME quote at 7197.25 and moves to 7190.00 when the CME fixture differs; stated-value end-to-end with `delta_points: 7.25`; no-source leaves `provenance.settlement` null) and `settlement-record.test.ts` (+2 — an authenticated write stores a `trader_stated` row with `statedBy` = token owner; a read-only key gets 403; a missing or not-yet-enabled store gets 503).
- Registered the new module in the repo's pinned inventories: `auth.test.ts` service-role reader / `createClient` allowlists and the client-import guard now include `lib/market-data/settlement-store.ts` (with the `// Server only.` header assertion), and `agent-openapi.test.ts` now expects 33 operations including `recordMarketSettlement`.

Final verification (coordinator-run): 220/220 tests pass across the lane suites and every test file importing a touched module; `npm run typecheck` exits 0; `npm run check:file-length` exits 0 (the three listed overages — `openapi.ts` 473, `measure.ts` 469, `openapi-schemas.ts` 462 — are pre-existing and grandfathered); `git diff --check` clean.
