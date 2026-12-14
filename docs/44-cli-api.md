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

## Implemented: API endpoints for answer/reveal (2026-12-13)

`POST /api/v1/scenario/{id}/answer` and `POST /api/v1/scenario/{id}/reveal`
(`lib/agent/scenario.ts` over the docs/43 gate RPCs, write scope, audited;
OpenAPI fragment `lib/agent/openapi-scenario.ts`). The answer body mirrors
the CLI flags (`action`, `requestId`, `expectedRevision`, `note?`,
`geometry?`, `correctsRevision?`) and stores the identical payload, so
hashes agree across modes; geometry validation is the same drag-handles
contract. Errors keep the house shape with the specific code in
`error.reason` (`answer_required`, `revision_conflict`,
`request_id_reused`, …). Reveal is a POST because it writes the reveal log.
Until the docs/43 migration is applied (owner call) the RPCs do not exist
and both endpoints fail closed `503 unavailable` — no outcome can leak.

## Implemented: CLI API mode for answer/reveal (2026-12-13)

`MOG_API_TOKEN=<agent key> npm run mog -- scenario answer|reveal --api
<base-url> --scenario <id> …` — same flags and typed JSON as local mode,
against the endpoints above, so an agent without repo access gets the
identical landscape. The key (write scope) comes from the environment,
never argv, and never prints. No local chain exists to default from, so
`--expected-revision` is required and a correction names
`--corrects-revision` explicitly; local validation (action, geometry,
tick grid) runs before any request, server errors keep their specific
code, `answer_required` keeps exit 3.

## Implemented: scenario import/show endpoints (2026-12-13)

`POST /api/v1/scenario/{id}/import` (write scope) takes the docs/43 export
envelope as its body, validates pins + blind hygiene before any write, and
lands blind and sealed reveal in their separate rows (`SupabaseLike` gained
the `insert` path). Create-only and resumable: re-importing the same
envelope replays (`replayed: true`, seal presence only — its pin cannot be
re-read under the insert-only grant, so the receipt's `revealSha256` is
`null` with `sealReplayed: true` rather than echoing the incoming pin,
which may not match the stored seal; receipt pins are always what is
stored), a partial import resumes at the seal,
and the same id with a different blind record is `409 scenario_conflict`,
never an overwrite. `GET /api/v1/scenario/{id}` (read scope) returns the
blind card in the CLI's `show` shape plus `currentRevision` to answer
against; the stored blind is re-pinned and leak-scanned before returning,
unknown ids are `404 scenario_not_found`. OpenAPI parity then 39 ops. Until
the docs/43 migration is applied both fail closed `503 unavailable`.

## Implemented: CLI API mode for validate/show/import (2026-12-13)

`scenario show|validate --api <base-url> --scenario <id>` (read scope) GETs
the blind card; the CLI re-pins and leak-scans it locally before anything
prints, so an unverified card never renders. `show` prints the card plus
`currentRevision`; `validate` prints pins and identity only, same as local.
`scenario import <export.json> --api <base-url> [--scenario <id>]` (write
scope) validates the envelope locally first — a tampered export never leaves
the machine — defaults `--scenario` to the export `decisionId`, and posts
the envelope; replay/conflict keep the server codes. With this, every
scenario command runs identically local or API; only the transport differs.

## Implemented: read-only scenario inbox list (2026-12-13)

`GET /api/v1/scenario?limit=1..200` (read scope, default 50) is the first
docs/45 agent-inbox slice: imported scenarios newest first with identity,
blind pin, `currentRevision`, and `awaitingJudgment` (true while no response
revision has landed), plus the awaiting count. No blind bodies and never
outcome bytes; the card still comes from `GET /scenario/{id}` and the seal
only from reveal. OpenAPI parity now 40 ops. Until the docs/43 migration is
applied it fails closed `503 unavailable`, like the rest.

## Implemented: CLI API mode for the inbox list (2026-12-13)

`scenario list --api <base-url> [--limit 1-200]` (read scope) GETs the
inbox above, newest first, so an agent can see what awaits judgment
without repo access — the first step of the complete experience from the
CLI side. `--limit` is validated locally (omitted = server default 50),
a stray `--scenario` is refused rather than ignored, and the reply is
shape-checked before printing: an item carrying a blind body or outcome
bytes fails closed (`bad_list`) instead of printing. There is no local
inbox, so list is API-only; without `--api` it is a usage error.

## Implemented: local pack validation (2026-12-13)

`scenario pack <export.json> [<export.json> ...]` validates a whole pack
before any import: every export passes its pins and blind leak scan, no
`decisionId` may repeat (import is create-only, so a duplicate would
conflict mid-pack), and the reply is count, the sorted policy versions
present, and per-file identity + pins — reveal content never prints, same
as `validate`. The first failing file is named (`file`) with no partial
ok. Local only; there is no pack endpoint, so `--api` pack is a usage
error. Import stays one export at a time, now against a checked set.

## Implemented: teaching validate/gallery (2026-12-13)

`mog teaching validate <artifact.json>` runs the docs/41 fail-closed
validator locally and prints identity and block shape only (id, schema
version, visibility, grade, block count, sorted block types) — artifact
body text, worked answers included, never prints; failures carry the
validator's path errors and name the file, so an agent can self-correct
without a repo checkout. `mog teaching gallery` prints the private
room-block specimen after re-validating it and checking it still covers
every block type (`gallery_incomplete` names any missing type): the
vocabulary reference an agent copies when composing a teaching artifact.
Local only; there is no teaching endpoint, so `--api` teaching is a
usage error and sends no request.

## Implemented: runner export (2026-12-13)

MogMech `mog runner export --in <request.json> --out <export.json>`
(request = bars + prior_rth_bars + settings, timeframe/source_count
carried per bar, sweep_params/filter_box dials parsed) runs the decision
pipeline locally and writes the docs/43 envelope file this CLI consumes:
`scenario validate|pack` locally, `scenario import --api` to land it.
Stdout is a receipt only (decisionId, status, policy, both SHA pins) —
reveal content never prints; an existing export file is never silently
overwritten, and `--api-url` is a usage error (no runner endpoint; the
pipeline runs where the bars are). Verified end to end: a runner export
validates and packs here with identical pins.

## Implemented: correction travels in the drill route (2026-12-13)

The `/scenario` drill no longer treats the first answer as the last word:
after the reveal, **Correct it** appends a new response revision naming
`corrects_revision` (the latest response), with the same hash chain,
request-id idempotency, and card pin as the original — a retry replays
rather than correcting the correction, and the same request id with
different content conflicts. The reveal returns the original answer and
result untouched plus every correction in landing order, so any consumer
sees both and the order; corrections never reopen the card or move the
reveal gate. Server: `DrillDesk.correct` + `correctCard` action; UI reuses
the call buttons, tick nudges, and note field in the reveal rail.

## Implemented: route inbox (2026-12-13)

`/scenario` now always renders the inbox (docs/45 first slice): imported
scenarios grouped **Needs your call** (revision 0) then **Answered**, with
corrections counted from later revisions — identity + revision state only,
read under the signed-in owner's RLS (`components/ScenarioInbox.tsx` +
pure `lib/scenario/inbox-view.ts`; the route cannot reuse server-gate,
which pulls `node:crypto`). Until the docs/43 migration is applied it
shows an honest "storage isn't live yet" state instead of an empty list,
and a malformed row hides the list (fail closed). The local drill joins
the same page only where a bar file is named; it no longer 404s the route.

Not yet: journal export from the original sketch.
No journal writes, no live data in this slice.

## Implemented: answer from the inbox card (2026-12-13)

Opening a blind card in the inbox now carries the answer form: long /
short (entry/stop/target seeded from the drill's starting geometry, tick
step, risk/reward/R readout) / wait / no-trade / discuss, plus the why
note. Save appends a response revision through the docs/43
`mogmine_scenario_append_revision` RPC under the owner's session, with
the identical payload the CLI/API store (`lib/scenario/answer-submit.ts`),
the canonical-JSON SHA pin computed in the browser
(`lib/scenario/canonical.ts`, now the one canonical home persistence.ts
re-exports), `expectedRevision` from the inbox row, and a request id kept
per unchanged draft so a retry replays instead of double-saving. Saving
again is a correction naming the last response revision (read from the
revision list on open; unreadable history closes answering, fail closed).
RPC conflicts surface in plain words; pre-migration the RPC is missing
and the form says storage isn't live yet.

## Implemented: reveal from the answered card (2026-12-13)

Once a response revision is on record — answered earlier or saved in the
same sitting — the inbox card shows **Reveal what happened**. It calls the
docs/43 `mogmine_scenario_reveal` RPC under the owner's session; the
database gate is the authority (no durable response, no reveal, no
reveal-log row), so the button appearing only after an answer is teaching
flow, not the enforcement. What comes back is shaped by
`lib/scenario/reveal-view.ts` (fail closed: wrong decision, malformed or
pre-decision aftermath bars refuse) and pin-checked in the browser
(canonical SHA-256 vs `reveal_sha256`) before anything renders. Shown:
sealed outcome + explanation, the whole aftermath as a 5m chart after the
visible tail with the decision marked (`aftermathPicture`, sharing the
drill reveal's document builder), and the machine replay's entry/exit/
net/net-R/hold when the export carried one — absent fields stay absent.
One open per card mount, so re-asking can't stack reveal-log rows.
Correcting after the reveal still appends above; the answer that opened
the gate (named by revision) stays untouched. Pre-migration the RPC is
missing and the section says storage isn't live yet.

## Implemented: review note after reveal (2026-12-13)

Under the opened seal, the card now carries the learning half: a note
plus an optional verdict — take it again / pass next time / can't tell
(judgment and outcome stay separate; can't-tell is a real answer).
Saving appends a `review` revision through the same docs/43 append RPC
(`lib/scenario/review-submit.ts` builds the payload,
`components/ScenarioReviewForm.tsx` is the form), pinned to the answer
that opened the gate (`response_revision`) and the exact sealed object
shown (`reveal_sha256`), so the lesson stays tied to its outcome even
after corrections. An empty review (no words, no verdict) is refused.
The head revision and last review are read fresh at save time — a
correction appended above since the card opened doesn't stale the
optimistic lock, a second review names the first as its correction,
and unreadable history closes saving, fail closed. Request id kept per
unchanged draft, so a retry replays. Pre-migration the RPC is missing
and the form says storage isn't live yet. Next: the after-page — Chris's
answers and reviews beside research ideas — or a CLI/API review verb so
agents append the same payload.

## Implemented: CLI/API review verb (2026-12-13)

Agents now append the same learning revision the route form stores.
Local: `scenario review <export.json> <chain.json> --request-id <id>
[--note …] [--verdict take-again|pass-next-time|cant-tell]` — refused
exit 3 `answer_required` until a durable response exists (the reveal
gate), pinned to that gate answer and the export's seal pin; a second
review corrects the first, retry replays. API: `POST
/api/v1/scenario/{id}/review` (write scope, OpenAPI parity now 41 ops)
and `scenario review --api … --response-revision <n> --reveal-sha256
<pin>` naming what the reveal returned, since no local chain/export
exists to pin from. One payload builder (`lib/scenario/review-submit.ts`)
serves route, CLI, and API, so hashes agree; an empty review (no note,
no verdict) refuses before any write in every mode. Next: the
after-page — answers and reviews beside research ideas.

## Implemented: after-page record on the answered card (2026-12-14)

Reopening an answered card now shows **Your record** above the answer
form: his call, every correction, and the review he wrote after the
seal, folded oldest-first from the append-only revision chain
(`lib/scenario/after-page.ts` pure view model,
`components/ScenarioRecord.tsx` reads payloads under his own RLS).
Geometry renders as entry/stop/target with risk/reward/R; corrections
name the revision they correct; a review names the gate answer it was
drawn from. Only `response`/`review` revisions are his words —
`scenario`/`note` bookkeeping stays off the page — and a malformed
row or payload hides the record rather than guessing (fail closed).
Nothing here reads the sealed reveal; outcome words still arrive only
through the gated reveal RPC. Saving an answer, correction or review
in the same sitting refolds the record without reopening the card.
Next: research ideas beside the record (agent-side note revisions are
the natural carrier), or the same record through CLI/API so agents
read his corrections back.

## Implemented: CLI/API record read-back (2026-12-14)

The after-page record now travels to agents too: `GET
/api/v1/scenario/{id}/record` (read scope, OpenAPI parity now 42 ops),
`scenario record --api …`, and local `scenario record <export.json>
<chain.json>` all return the same fold the answered card renders
(`lib/scenario/after-page.ts` via `recordScenario` in
`lib/scenario/server-gate.ts`): entries oldest-first with headline,
geometry lines, and note, plus `latestCall` / `latestVerdict` and the
head `currentRevision`. Only `response`/`review` revisions surface —
bookkeeping kinds and the sealed outcome never do, and the CLI refuses
a record smuggling outcome bytes. An unanswered card is an empty
record, an unknown id is 404, and a malformed or head-mismatched chain
fails closed rather than presenting a partial record as the whole.
Next: research ideas beside the record (agent-side note revisions).

## Implemented: research ideas beside the record (2026-12-14)

The after-page now carries the agent half Chris asked for: an attributed
research idea appends as a `note` revision (the kind docs/43 already
allows) and folds into the record beside his call, corrections and
review, under its author's name — never as his words, and it never moves
`latestCall`/`latestVerdict`. One payload builder
(`lib/scenario/note-submit.ts`) serves CLI and API: `author` (required,
<=80 chars) and `note` (required) pinned to the gate answer
(`response_revision`) and the sealed outcome it was drawn from
(`reveal_sha256`), so an idea cannot float free of the answer/seal pair
or land before a durable response (local CLI gates on the same
`answer_required` rule as reveal; API callers name the pins the reveal
returned). A second note by the same author corrects the first
(`corrects_revision`); another author's note stands as its own entry.
Surfaces: local `scenario note <export.json> <chain.json> --author …
--note …`, `POST /api/v1/scenario/{id}/note` (write scope, OpenAPI parity
now 43 ops), and `scenario note --api …`; the record fold
(`lib/scenario/after-page.ts`) shows authored notes and still hides
authorless `note` bookkeeping, while a note claiming an author without
valid pins/note fails the whole record closed. Until the docs/43
migration is applied (owner call) the API endpoint fails closed like the
rest. Next: a research-idea prompt on the card after reveal, or fresh
random-moment sampling for the drill.

## Implemented: research-idea prompt on the card after reveal (2026-12-14)

The revealed card now closes the loop visually: under Chris's review
form, `components/ScenarioResearchPrompt.tsx` shows a copyable prompt
(`lib/scenario/research-prompt.ts`, pure/client-safe) carrying the exact
pins — scenario id, the answer revision that opened the seal, and the
`reveal_sha256` — plus the two CLI-wrapping-API commands an agent needs:
`scenario record --api` first (his call, corrections, review, existing
ideas, head revision), then `scenario note --api` with those pins,
`--author <your name>` and `--corrects-revision` for correcting its own
earlier idea. The prompt instructs challenge over agreement and keeps
judgment separate from outcome; it saves nothing itself, so Chris never
authors an agent note and no idea can float free of the answer/seal pair.
A malformed id (restricted to a shell-safe charset) or pin fails closed
and renders nothing. Next: fresh random-moment sampling for the drill.

## Implemented: review/research provenance verified against the recorded reveal (2026-12-14)

A review or research idea previously only had to carry a well-formed
`reveal_sha256` and some `response_revision` — format, not provenance:
the API would store a lesson pinned to a seal that was never opened, or
to an answer that never opened it. Now both ends verify. At write time
the prepared docs/43 append RPC (still unapplied, owner call) refuses a
`review` or authored `note` unless a reveal-log row records the seal
being opened for the named answer and the pin equals the sealed
object's pin (`reveal_required` 403 / pin-mismatch 22023, plain words
on the card; authorless bookkeeping notes stay exempt, idempotent
replays were verified when they landed). At read time the after-page
fold (`lib/scenario/after-page.ts`) verifies the chain itself: the
named answer must be the first response (the gate), every post-reveal
entry must pin one consistent seal, corrections must name an earlier
entry of their own kind (a research correction, its own author's), and
duplicate revisions refuse. The local `scenario record` additionally
passes the export's true seal pin, so its fold checks pins against the
actual recorded reveal exactly; the card/API record never learn the pin
and still get gate/correction/consistency verification. Next: CLI
convergence between the Mech Python adapter and the Mine TypeScript
CLI, or shared decision-time market context in random scenarios.

## Implemented: research prompt retrieves chart + aftermath (2026-12-14)

The research-idea prompt previously sent an agent only to the record
and the note verb — words about a card it had never seen. It now walks
the tape first: `scenario show --api` for the blind card (visible bars,
decision-time context), then `scenario reveal --api` for the aftermath,
with a hard stop if the returned `reveal_sha256` or gate-answer
revision differs from the pins on the card, then record, challenge,
append. The CLI half of that trust: an API reveal is now re-pinned
locally before printing (canonical SHA vs `revealSha256`, scenario id
must be the card asked for, gate `responseRevision` present), mirroring
the blind card/record/list shape checks — a tampered or wrong-card
aftermath refuses `bad_reveal` whole, outcome bytes never print
unverified. Next: CLI convergence between the Mech Python adapter and
the Mine TypeScript CLI, or shared decision-time market context
(canonical Bridge levels) in random scenarios.

## Implemented: sampling-provenance qualification (2026-12-14)

A sampled pack previously qualified its draw only in the sampler CLI
receipt (tape hash on stdout); once imported, nothing in the record said
which tape or eligible pool a moment came from. MogMech sampler policy
is now `random-moment-v2` (its docs/46): each blind record carries
`settings.sampling_provenance` inside the SHA-pinned blind payload --
bars hash computed from the bar content, tape file hash, eligible
moments/sessions, pack size, draw rank, session. `parseScenarioExport`
qualifies it here with the same error strings as MogMech
`validate_scenario_export`: v2 without provenance refuses, inconsistent
provenance (rank beyond the pool, pack larger than eligible sessions,
malformed hashes) refuses wherever it appears, and v1 packs -- the
seed-20261214 six-moment pack included -- stay valid, grandfathered
rather than silently re-qualified. Next: shared decision-time market
context (canonical Bridge levels) in random scenarios.
