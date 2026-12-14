# 41 — MogMine Showmob Teaching Contract v1

## 1. Overview & Provenance

Showmob Teaching Contract v1 defines a **private-only** (`visibility: "private"`), **fail-closed** (`schemaVersion: 1`) structured artifact format for MogMine teaching modules.

Every `TeachingArtifact` carries:
- `id`: unique artifact identifier
- `schemaVersion`: `1`
- `visibility`: `"private"`
- `title`, `summary`
- `grade`: `"HOLDS" | "FAILED" | "UNTESTED" | "VERIFIED-CODE"`
- `receiptRef?: string` (**required** and non-empty when `grade === "HOLDS"`)
- `knownAt?: string` (ISO-8601 timestamp)
- `blocks`: `TeachingBlock[]` (unique `id` per block)

## 2. Semantic Tokens & Contrast (`lib/teaching/tokens.ts`)

AI-generated artifacts may only reference semantic tone names—never raw hex colors:

- `SEMANTIC_TONES`: `note`, `positive`, `warning`, `risk`, `neutral`, `gold`
- `contrastRatio(fgHex, bgHex)` and `verifyPaletteContrast()` verify that every tone achieves **>= 4.5:1** WCAG AA contrast against MogMine's obsidian background (`#0b0e14`).
- `heroDensityForBlockCount(count)`:
  - `<= 2` blocks → `"micro"`
  - `<= 5` blocks → `"short"`
  - `> 5` blocks → `"full"`

## 3. Easel Block (`annotated-figure`)

`annotated-figure` renders decision-time and retrospective chart/schematic figures with structured callouts:

- `figureRef`: reference to the figure asset
- `pictureClass`: `"decision_time" | "retrospective" | "synthetic" | "schematic"`
- `knownAt`: ISO-8601 timestamp (**required** when `pictureClass === "decision_time"`)
- `outcomeHidden`: boolean (**must be `true`** when `pictureClass === "decision_time"`)
- `truthClass`: provenance/truth classification string
- `callouts`: `FigureCallout[]`

## 4. Teaching Block Primitives (`lib/teaching/schema.ts`)

`TEACHING_BLOCK_TYPES` (14 primitives):
1. `hero` — title, subtitle, badge, density
2. `text` — heading + body
3. `note-callout` — semantic callout
4. `stat-strip` — compact metric strip
5. `compact-table` — columns + rows
6. `comparison` — left vs right side-by-side
7. `steps` — ordered step list
8. `annotated-figure` — easel block with callouts & `decision_time` guardrails
9. `exercise` — `options`, `correctOptionId` (must exist in `options`), `workedAnswer`, `workedAnswerHiddenByDefault: true`
10. `fill-in` — learner commitment prompt
11. `reveal` — gated disclosure (`requiresCommitFrom?: string` must reference an **earlier** `fill-in` block `id`)
12. `choice` — decision branch options
13. `checklist` — verification/action items
14. `slideshow` — in-page slide deck

## 5. Fail-Closed Validation & Gallery CI Rule (`lib/teaching/validate.ts`)

`validateTeachingArtifact(input)` returns `{ ok: true, artifact }` or `{ ok: false, errors }` with exact JSONPath (e.g. `$.blocks[2].options[0].label`). It rejects:
- Non-v1 `schemaVersion` or non-`"private"` `visibility`
- Duplicate block `id`s or unknown `type`s
- Raw hex tones or unknown tone names
- Raw HTML/script injection (`<script`, `<iframe`, `onerror=`, `javascript:`)
- `reveal.requiresCommitFrom` pointing to a missing or later block
- `decision_time` figures with `outcomeHidden !== true` or invalid `knownAt`
- `grade === "HOLDS"` without `receiptRef`
- `exercise.correctOptionId` missing from `options` or `workedAnswerHiddenByDefault !== true`

**Gallery CI Rule:** Every teaching artifact fixture or gallery entry must pass `validateTeachingArtifact(artifact).ok === true` in CI before merge.

## 6. Explicitly Left Behind (Out of Scope for v1)

- No static repo-JSON publishing (`import.meta.glob` or public static bundles)
- No Supabase schema migrations or public sharing tables
- No raw hex colors or custom CSS from AI output
- No unvalidated HTML/markdown-with-script rendering
