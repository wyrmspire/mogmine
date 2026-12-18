# 47 — EYE: the judgment journal

Chris approved 2026-12-18. MogMine journals his trades; EYE journals his
judgment. Agents populate it, he interacts with it, and they learn from
his responses. It is a native MogMine page with its own data model — not
a GitHub dashboard and not a separate app. It is also his bulletin board
for how the software changes: what changed, when, which PR/version, and
— when a change came from one of his answers — a link back to that
answer. Him in the loop on all of it, not just agent perceptions.

## Page: `/eye`

- **Awaiting judgment** — the queue. Cards sort blocking first, then by
  age (normal, then whenever, inside each priority by oldest first);
  answered items follow, most recently answered first. A filter row
  groups by kind. Priority is shown in plain words on every card;
  blocking gets an outlined badge, the rest no alarm styling.
- **What changed** — the board. Change notices agents post, merged with
  the revisions agents record against items, newest first. An entry
  linked to an item names the question it came from and jumps to it.
- **New markers** — an item is "new" until he opens or answers it
  (`seen_at`). The header counts unseen items. In-app only: no push, no
  email. The mobile dock is the docs/45 five (his choice); Eye joins the
  rooms list in `lib/studio-shell.ts` (sidebar / More) in this slice.

Each card shows the question, the submitting agent, the kind and
priority, the detail, and the artifact (chart / specimen / experiment /
feature version reference). Answering offers the item's options plus a
free-text suggestion and a "why" explanation, and asks whether he
answered on his own or with help (unrecorded reads as `unknown`). An answer is appended; a re-answer is
a new revision beside the old one, never an edit.

## Kinds and priorities (fixed vocabularies)

Kinds (`category`): `picture_verdict` (judge a chart/specimen),
`definition_pick` (choose between named definitions/options),
`look_and_feel` (UI/visual judgment), `trading_question` (how he trades
or perceives markets), `software_change`, `other`.

Priorities: `blocking` (the fleet is parked until he answers), `normal`,
`whenever`. Submitting agents set priority honestly.

## Data model

Migration `supabase/migrations/20261218070000_mogmine_eye.sql` —
**prepared, not applied** (the docs/43 scenario pattern: no
`supabase db push` to showmob-dev without an explicit owner call; the
page and API fail closed as unavailable until then). MogMine objects
only.

- `mogmine_eye_items` — user_id, id, agent, category, priority,
  question, detail, options (jsonb), artifact (jsonb), status
  (awaiting/answered), seen_at, answered_at, created_at, updated_at.
  The only mutable table: his page moves status/seen/answered.
- `mogmine_eye_answers` — append-only; (item_id, revision), choice,
  free_text, explanation, assistance (independent / assisted / unknown). The latest
  revision is the current answer. Absent assistance is stored as
  `unknown`, never defaulted to `independent`: a stored `independent`
  means he explicitly said he answered on his own.
- `mogmine_eye_revisions` — append-only agent follow-ups on an item:
  (item_id, revision), agent, body, ref (PR/commit). These surface on
  the item and in the What-changed feed.
- `mogmine_eye_changes` — the board: id, agent, title, body, ref_kind
  (pr/commit/version/release/other), ref, eye_item_id (nullable, no FK
  by design — a notice must never be refused because its cause was
  deleted; the API verifies the item exists at post time).

RLS mirrors the scenario tables: owner-only policies gated on
`mogmine_is_allowed()`, service_role full, append-only tables refuse
UPDATE by trigger. The tables are not in `mogmine_replace_rows`: a
restore must never delete judgment history.

## Agent API

House pipeline (agent tokens, scopes, audit — `lib/agent/eye.ts` over
`lib/eye/server.ts`; validation in `lib/eye/model.ts`):

| Route | Method | Scope | What |
| --- | --- | --- | --- |
| `/api/v1/eye` | GET | read | Items folded with his latest answer + revisions; counts of awaiting and unseen |
| `/api/v1/eye` | POST | write | Submit a question `{ id, agent, category, priority?, question, detail?, options?, artifact? }` |
| `/api/v1/eye/{id}` | GET | read | One item, folded |
| `/api/v1/eye/{id}/revision` | POST | write | Record what the software did about an answer `{ agent, body, ref? }` |
| `/api/v1/eye/changes` | GET | read | The board |
| `/api/v1/eye/changes` | POST | write | Post a change notice `{ id, agent, title, body?, refKind?, ref?, eyeItemId? }` |

Agents never write answers — an answer exists only because Chris made
it on the page. Agents post change notices themselves; there is **no
GitHub webhook scraper**.

## Seeds

`supabase/seeds/eye-seed.sql` — the four real items awaiting his
judgment on 2026-12-18 (W54 floored stop pictures, the corrected
W53/W55 route picture, the W4 8 p.m. definition pick, S-003
straddle-vs-split), run by hand after the migration is applied;
idempotent; refuses to guess the owner unless exactly one
`mogmine_allowed_users` row exists. No change notices are seeded — the
board starts empty and fills as agents post.

## Images in v1

All four seed artifacts are **references** (repo + commit + what the
picture is), rendered as text. The specimen PNGs live in MogMech and are
not web-served by MogMine; `artifact.imageUrl` renders an image when a
submitter supplies a real served URL. Building an upload/serve pipeline
for specimen images is explicitly not in v1.

## Not in v1

- Applying the migration (owner call, like docs/43).
- Image upload/serving for specimens (references only).
- Push/email notifications (in-app markers and counts only).
- A dock/tab-bar badge (the dock is his chosen five; Eye is a room).
- Answers through the agent API, a `mog` CLI surface, OpenAPI entries.
- GitHub webhooks or any automatic change detection.
