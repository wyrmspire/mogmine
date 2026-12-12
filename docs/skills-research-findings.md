# `researchFindings@1` Skill

`researchFindings@1` queries the vendored MogBridge research findings export (`lib/bridge-artifacts/findings/findings-export-v1.json`) verified against `lib/bridge-artifacts/manifest.json`.

## Parameters

- `status` (`"all" | "CLOSED" | "completed" | "OPEN" | "ACTIVE" | "REJECTED"`, default `"all"`): Filters findings by status.
- `limit` (`integer`, `1..50`, default `20`): Caps the number of returned entries.

For programmatic callers (`runResearchFindings` / `queryBridgeFindings`), an optional `topic` substring filter is also supported across `id`, `title`, `citation`, `limitations`, and `provenance` fields.

## Outputs

- `totalMatched`: Total number of entries matching the filter.
- `returned`: Number of entries returned after applying `limit`.
- `entriesJson`: JSON-serialized array of compact entries containing `id`, `title`, `citation`, `provenance`, `evidence_grade`, `status`, and `limitations`.
