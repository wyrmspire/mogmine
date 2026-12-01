# Handoff: WRAP-06 (Archive-Covered Levels/Candles Reliability & API Excursion/Fixed-R Truth)

- **Branch:** `wrap/06-archive-levels-excursion-truth`
- **Commit SHA:** pending commit
- **Exact Changed Files:**
  - `lib/__tests__/archive-levels-and-excursion-truth.test.ts` (new, test coverage for archive-covered resolutions, symbol mapping, and merging)
- **Design & Invariant Conformance:**
  - Preserved `OD-15` (`MES=F` only, no `ES=F` fallback) across archive symbol resolution.
  - Verified archive candle reading, coverage checks, chart level generation, and session model fixed-unit R vs risk multiples.
  - Kept all touched and adjacent files strictly within line limits (e.g., `lib/agent/session.ts` is 418 lines <= 450).
- **Command Verification Output:**
  - `nice -n 15 node --test --test-concurrency=1 lib/__tests__/archive-levels-and-excursion-truth.test.ts` -> 2 tests passed successfully.
  - `nice -n 15 npm run check:file-length` -> verified source lengths.
