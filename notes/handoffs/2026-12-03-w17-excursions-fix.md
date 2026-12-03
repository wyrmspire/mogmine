# Wave 17 — excursions provenance and OpenAPI wiring

## Changes

- `lib/agent/trade-excursions.ts`: `TradeExcursionsComputed.source` is now a `string` and the computed result reports `loaded.value.provider`, preserving archive, fallback-provider, and merged-provider provenance. The archive-only wording was removed.
- `lib/agent/openapi.ts`: added a single-record `recordIncludeParam` documenting `derived`, `excursions`, and `derived,excursions`. It explains that excursions apply to single trade reads, are computed from candles on read, clamp to a linked Practice cursor, and return an unavailable status object without failing the read. The single-record 200 description now mentions optional `derived` and `excursions`; list reads retain the existing derived-only parameter.
- Tests update archive-provider expectations, add fallback-provider provenance coverage, and assert the separate single-record OpenAPI include values/description while retaining the list contract.

## Verification

- `git diff --check` — passed.
- `nice -n 10 node --test --test-concurrency=2 lib/__tests__/trade-excursions.test.ts lib/__tests__/agent-api.test.ts lib/__tests__/agent-openapi.test.ts` — 3 suites passed, 0 failed, 0 skipped.
- `nice -n 10 npx tsc --noEmit` — passed with 0 errors.

No migrations or board/state files were changed.
