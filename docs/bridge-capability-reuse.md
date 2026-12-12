# Bridge Capability Reuse Architecture

## Decision

**One authoritative definition per observation.** MogBridge owns the canonical producer definitions for market structure, levelsets, terrain, and findings. Bridge emits versioned JSON artifacts; MogMine consumes those artifacts read-only via typed loaders and Strategy Lab skills and **never** reimplements Bridge's producer logic.

## Principles

1. **Single Authoritative Producer**: MogBridge is the sole source of truth for levelset-5, terrain, and findings definitions. MogMine does not duplicate or fork producer formulas.
2. **Versioned JSON Artifacts**: Bridge emits self-describing, content-hashed JSON artifacts (e.g., `mogbridge-levelset-5`) with explicit `provenance` (`schema_version`, `code_sha`, `inputs_hash`, `params_hash`).
3. **Read-Only Vendoring & Integrity Verification**: MogMine vendors pinned Bridge artifacts under `lib/bridge-artifacts/` with a `manifest.json` recording `sourceRepo`, `sourceCommit`, `sourcePath`, `localPath`, and `sha256`. Loaders verify the SHA-256 digest before returning data.
4. **Optional Strategy Lab Integration**: Strategy Lab skills (such as `levelInteraction@1`) may accept an optional `bridgeLevelsetId` parameter to consume canonical Bridge levels while preserving MogMine's static levels as the default.

## Observation → Owner → MogMine Access Path

| Observation | Authoritative Owner | Bridge Artifact / Schema | MogMine Access Path |
| :--- | :--- | :--- | :--- |
| Canonical Levelset-5 (`levels_used`, `drawings`, `adr`) | MogBridge | `mogbridge-levelset-5` (`session-data/*-levelset5-*.json`) | `lib/bridge-artifacts/levelset-loader.ts` (`loadBridgeLevelset`, `getCanonicalLevels`, `getAdrZones`) & optional `bridgeLevelsetId` in `levelInteraction@1` |
| ADR14 / ADR7 Proximity Zones | MogBridge | `mogbridge-adr-proximity-1` (embedded in `levelset-5`) | `lib/bridge-artifacts/levelset-loader.ts` (`getAdrZones`) |
| Session Terrain & Regime Context | MogBridge | Versioned terrain JSON artifact | Read-only loader under `lib/bridge-artifacts/` (consumed by Strategy Lab skills) |
| Research Findings & Evidence | MogBridge | Versioned findings JSON artifact | Read-only loader under `lib/bridge-artifacts/` (surfaced in Strategy Lab / reports) |
