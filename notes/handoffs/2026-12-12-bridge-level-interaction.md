# Wave 3 — bounded Bridge-style intelligence in MogMine

Coordinator: Codex. Local MogMine base `1dbd5e3a2e0b98e2ae08f3f24d8d3209ab3ccf1c`; pre-existing Wave 2 coverage and printcode edits preserved. Reference: newer fork snapshot `3fb594a05484d3fcbf58a44b615f7a690d3697c0`, `lib/level-interactions/index.ts` draft-1.

Implemented `levelInteraction@1` in existing discovery/skills-run interfaces: three completed contiguous 5m bars, existing static app level known before observation starts, touch and close position per bar, latest candle range/body relation, close travel and raw volume. No new endpoint or engine; no risk/R requirement. Missing bars, late/absent level and off-grid prices fail closed. Missing volume preserves price observations. Dynamic levels excluded; no same-clock volume/intent/edge inference. Metadata carries price, approximate input flag, level availability and observed/known-at UTC times.

Owned files: `lib/strategy-lab/skills/interaction.ts` (new), registry import/entry, `lib/__tests__/skills-interaction.test.ts` (new), `docs/skills-level-interaction.md` (new), this handoff. No dependency, coverage, journal, auth, risk or persistence modifications.

Verification deferred to coordinator wave boundary. `git diff --check` passed. Run from MogMine with process-only `MOGBRIDGE_REFERENCE_ROOT` set to workspace `work/census/lab`:

`node --test --test-concurrency=1 lib/__tests__/skills-interaction.test.ts lib/__tests__/skills-execute.test.ts lib/__tests__/agent-openapi.test.ts`

Run `npm run typecheck` after health lane restores the declared rasterizer dependency. Six new tests include real API-execution causality plus actual pinned Bridge observer/math imports; two explicitly skip without the environment variable, so a standalone pass is insufficient for parity acceptance.

Matched-input ADR/math scope: compare `specFor`, `toTicks`, `snapToTick`, and `computeAdrBands` between current app and pinned Bridge for ordinary/off-grid/exact-half inputs. Existing outer ADR14 arithmetic can agree while source sessions and D-033 band geometry differ. Current app retains ADR14 + 0.33 inner lines; canonical newer producer requires separate analytical/executable ADR7/14 values. No accounting or ADR formula migration attempted.

No tests run by worker, production deployment, database/memory/owner writes, migration, exploratory research, ledger action or data download.
