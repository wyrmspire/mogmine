# Requested-session Bridge artifact selection

Operational code calls `loadBridgeLevelsetForRequest({sessionDate, symbol, asOf, artifactId?})`.
All three identity/time fields are required. Instrument matching is exact; MES cannot silently use ES. `asOf` must include a timezone and cannot precede the artifact cutoff. A session without a matching export remains unavailable; this does not prove its source data is absent.

The reader requires one matching levelset-5 manifest entry, verifies its SHA-256 before parsing, checks payload session/schema/instrument and cutoff, and rejects nonfinite prices. Multiple matching versions require an explicit unique artifact ID. Relative paths and symlink-resolved targets must remain inside the trusted application artifact directory.

Errors are `BridgeLevelsetSelectionError` with a stable code: `invalid-request`, `unavailable`, `ambiguous`, `integrity`, or `not-known-yet`. Consumers should withhold the context, preserving the code and safe explanation. They must not retry with a default specimen.

`PremarketContextOptions.request` enables this path and decision-time research filtering. The existing no-request `loadBridgeLevelset(id?)` and no-request simulated bundle are retained only for historical fixture compatibility. The trusted-directory reader factory supports isolated application tests and is not a request parameter or user file-browser feature.

This change selects existing exported evidence. It does not create current data, certify TradingView feed parity, or authorize persistence/deployment.
