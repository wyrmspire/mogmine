# Wave 26 Lane T2 — guide content + anchors

**Lane:** T2 (guide CONTENT), coordinator-direct after agy sign-in failure.
**Branch:** `wave-26/t2-guide-content` · **PR:** opened from this branch (see PR body).

## Worker note (fleet discipline)

agy was tried first, per the lane brief: `~/.local/bin/agy usage` returned
"Error: Please sign in to view account usage. Launch the CLI without arguments
to sign in." — the known sign-in persistence problem; agy is signed out for SSH
use. The coordinator therefore did the writing personally. Both facts stand:
agy was attempted, and the content below is coordinator-authored.

## What this lane delivers

Guide content for the main pages not covered by T1's worked examples
(home/state and plan live with the engine). At build time `lib/guides/` did
not yet exist on main, so home/state and plan were left to T1 per the lane
split — no keys here repeat the registry's.

- **New file `lib/guides/content.ts`** — exports `CONTENT_GUIDES:
  Record<string, GuideStep[]>` in the exact registry shape (local `GuideStep`
  interface mirrors the contract: `{ id, anchor, title, body }`). A header
  comment states the two maps are unioned where the engine consumes them.
  9 route keys, 42 steps total, 3–6 steps per page, one-sentence bodies in
  plain words, ordered as the page's core loop is actually used.
- **`data-guide="<anchor>"` attributes** added to the target elements in the
  page components — attribute-only edits, no visual or structural changes.
  Every anchor named in `content.ts` was grep-verified to exist in the
  components.

## Per-page steps and anchors

| Route key | Steps | Anchored elements |
|---|---|---|
| `/trades/[id]` | 6 | AppShell ＋ Add trade buttons (topbar + dock) `add-trade`; AddTradeSheet price fieldset `trade-prices`, save button `trade-save`; TradeDetail main section `trade-chart`, exit-reason chips `trade-exit-reason`, review actions `trade-review-actions` |
| `/review` | 5 | ReviewScreen day-chips nav `review-days`, queue card `review-queue-card`, "Take it again?" block `review-take-again`, blind-review switch `review-blind`, Reviewed ✓ button `review-finish` |
| `/review/day/[date]` | 4 | DayReviewScreen trades section `day-trades`, plans section `day-plans`, lesson section `day-lesson`, actions row `day-done` |
| `/drills` | 5 | DrillScreen decks card `drill-decks`, sealed chart frame `drill-chart`, answer buttons `drill-answers`, reveal block `drill-reveal`, score card `drill-score` |
| `/practice` | 5 | PracticeWorkspaceHome campaign header `practice-campaign`, "+ New historical session" button `practice-new-session`, passes list `practice-passes`, unlinked-trades section `practice-unlinked`; PracticeScreen new-pass form `practice-new-pass` |
| `/memory` | 4 | MemoryScreen Add button `memory-add`, filters `memory-filters`, Needs review section `memory-needs-review`, Confirmed section `memory-confirmed` (the section helper gained an optional anchor parameter) |
| `/development` | 4 | GoalSlot month/week sections `dev-month-goal` / `dev-week-goal` (chosen from the slot's horizon), DevelopmentScreen weekly-review entry card `dev-weekly-review`, History heading `dev-history` |
| `/development/week/[week]` | 4 | WeekReviewScreen week nav `week-nav`, day-by-day list `week-days`; GoalSlot week section `dev-week-goal`; WeekNotes section `week-notes` |
| `/playbooks` | 5 | PlaybookBinder mode tabs `playbook-views`, binder grid `playbook-grid`, Edit playbooks link `playbook-edit`; PlaybookCard article `playbook-card`; PlaybookEvidenceStrip root `playbook-evidence` |

The `/trades/[id]` guide follows the real logging flow: the ＋ button and the
sheet steps resolve on any page (the sheet is global via AppShell), and saving
a trade routes to the trade page, where the remaining steps land.

## Verification

- Anchor cross-check: all 42 `anchor:` values in `content.ts` found as
  `data-guide` attribute values in `components/` (scripted grep, zero missing).
- `npm run typecheck` — see PR body for the result at open time.
- `npm run check:file-length` — exit 0 (`content.ts` is 289 lines).
- No BOARD.md / NOTES.md / DECISIONS.md edits. No behaviour changes: every
  component edit adds a `data-guide` attribute (MemoryScreen's section helper
  passes it through; `data-guide={undefined}` renders nothing when unset —
  the closed/superseded `<details>` list does not use the helper).
