# 44 — CLI wrapping API: always CLI local

One `mog` CLI, local files or MogMine API underneath, same commands.
Contracts: typed JSON, blind future-invariant, reveal sealed, SHA pins,
expectedRevision/idempotency, policy named. Agent landscape: docs/34 index,
skill list, BOARD, this contract — no repo needed.

## Implemented: local-file mode (2026-12-13)

`npm run mog -- scenario <command> …` (`scripts/mog.mts` wiring,
`lib/scenario/cli.ts` pure core, tests `lib/__tests__/scenario-cli.test.ts`).
Input is a MogMech runner export envelope (docs/43); answers live in a
chain file holding the append-only revision array.

| Command | Does | Never |
|---|---|---|
| `scenario validate <export.json>` | identity + policy + SHA pins | prints reveal content |
| `scenario show <export.json>` | blind card payload only | includes outcome keys |
| `scenario answer <export.json> <chain.json> --action long\|short\|wait\|no-trade\|discuss --request-id <id> [--expected-revision n] [--note text] [--entry p --stop p --target p] [--tick size]` | appends a hash-chained response revision (creates the chain file) | edits an earlier revision |
| `scenario reveal <export.json> <chain.json>` | opens the seal, naming policy + unlocking response revision | opens before a durable response exists |

- **Correction travels**: answering again appends a new revision whose
  payload names `corrects_revision`; the original answer stays in the
  chain, so any consumer (route, review, agent) sees both and the order.
- **Idempotency**: `--request-id` is required; a retry replays the landed
  revision, the same id with different content conflicts
  (`request_id_reused`). `--expected-revision` defaults to the current
  chain length; a stale value conflicts with the current revision named.
- **Fail closed**: tampered export (pin mismatch, blind leak), broken
  chain (pin/link), or a chain for another scenario all refuse before any
  write. Output is one typed JSON object on stdout, errors included.
- **Exit codes**: 0 ok, 2 usage/validation/conflict, 3 `answer_required`.

- **Response geometry** (2026-12-13): `--entry/--stop/--target` on a
  long/short answer, all-or-none, tick-snapped (`--tick`, default 0.25),
  crossing geometry refused with the drag-handles issues named — never
  clamped (docs/42). Wait/no-trade/discuss carry no handles. The geometry
  rides in the revision payload, so a correction's new numbers travel
  beside the original; the reply adds the points/ticks/R readout.

Not yet: pack commands (`scenario pack`, teaching
validate/gallery, runner run/export, journal export) from the original
sketch; API mode — same commands against MogMine endpoints once the
scenario route exists, so an agent without repo access gets the identical
landscape. No journal writes, no live data, no deploy in this slice.
