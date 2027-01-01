// EYE (docs/47): the fold from stored rows to what the page and the agent
// read-back render — item/answer/revision folding, queue order, unseen
// counting, category grouping, and the What-changed feed merge. Pure;
// vocabularies and validation live in lib/eye/model.ts.
import {
  EYE_ASSISTANCE, EYE_CATEGORIES, EYE_CATEGORY_LABELS, EYE_PRIORITIES, EYE_PRIORITY_RANK,
  EYE_REF_KINDS, eyeBuiltinChoiceLabel, isRecord, parseArtifact, parseOptions,
} from "./model.ts";
import type {
  EyeArtifact, EyeAssistance, EyeCategory, EyeOption, EyePriority, EyeRefKind,
} from "./model.ts";

// ---- Stored rows → views -------------------------------------------------

export interface EyeAnswerView {
  revision: number;
  choice: string | null;
  choiceLabel: string | null;
  freeText: string | null;
  explanation: string | null;
  assistance: EyeAssistance;
  createdAt: string;
}

export interface EyeRevisionView {
  revision: number;
  agent: string;
  body: string;
  ref: string | null;
  createdAt: string;
}

export interface EyeItemView {
  id: string;
  agent: string;
  category: EyeCategory;
  categoryLabel: string;
  priority: EyePriority;
  question: string;
  detail: string | null;
  options: EyeOption[];
  artifact: EyeArtifact | null;
  status: "awaiting" | "answered" | "retired";
  seenAt: string | null;
  answeredAt: string | null;
  /** Retirement audit (NerdOut 71): set only when status is "retired". The
   *  item's answers and revisions stay folded in below — history is kept. */
  retiredAt: string | null;
  retiredBy: string | null;
  supersededBy: string | null;
  retireReason: string | null;
  createdAt: string;
  /** The latest answer revision, or null while awaiting. */
  answer: EyeAnswerView | null;
  answerCount: number;
  /** True when the stored history is longer than the fetched window: the
   *  latest answer/revision is always in the window, but answerCount is
   *  then a lower bound. Surfaced, never silent. */
  answersTruncated: boolean;
  revisionsTruncated: boolean;
  revisions: EyeRevisionView[];
}

export interface EyeChangeView {
  id: string;
  agent: string;
  title: string;
  body: string | null;
  refKind: EyeRefKind | null;
  ref: string | null;
  eyeItemId: string | null;
  createdAt: string;
}

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length >= 1 && v.length <= max;
const isOptText = (v: unknown, max: number): v is string | null =>
  v === null || (typeof v === "string" && v.length <= max);
const isTime = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
const isOptTime = (v: unknown): v is string | null => v === null || isTime(v);

function storedOptions(raw: unknown): EyeOption[] | null {
  if (raw === null || raw === undefined) return [];
  const errors: string[] = [];
  const parsed = parseOptions(raw, errors);
  return errors.length ? null : (parsed ?? []);
}

function storedArtifact(raw: unknown): EyeArtifact | null | undefined {
  if (raw === null || raw === undefined) return null;
  const errors: string[] = [];
  const parsed = parseArtifact(raw, errors);
  return errors.length ? undefined : parsed;
}

/** One stored item row → view, or null when the row is malformed (never guessed at). */
export function rowToEyeItem(row: unknown): EyeItemView | null {
  if (!isRecord(row)) return null;
  if (!isText(row.id, 200) || !isText(row.agent, 100) || !isText(row.question, 2000)) return null;
  if (typeof row.category !== "string" || !(EYE_CATEGORIES as readonly string[]).includes(row.category)) return null;
  if (typeof row.priority !== "string" || !(EYE_PRIORITIES as readonly string[]).includes(row.priority)) return null;
  if (!isOptText(row.detail, 8000)) return null;
  if (row.status !== "awaiting" && row.status !== "answered" && row.status !== "retired") return null;
  if (!isOptTime(row.seen_at) || !isOptTime(row.answered_at) || !isTime(row.created_at)) return null;
  // Retirement columns exist only after the retirement migration; a row from
  // before it simply has none, which folds as nulls — never a guess.
  const retiredAt = row.retired_at === undefined ? null : row.retired_at;
  const retiredBy = row.retired_by === undefined ? null : row.retired_by;
  const supersededBy = row.superseded_by === undefined ? null : row.superseded_by;
  const retireReason = row.retire_reason === undefined ? null : row.retire_reason;
  if (!isOptTime(retiredAt) || !isOptText(retiredBy, 100) || !isOptText(supersededBy, 500) || !isOptText(retireReason, 2000)) return null;
  if (row.status === "retired" && (retiredAt === null || supersededBy === null)) return null;
  const options = storedOptions(row.options);
  if (options === null) return null;
  const artifact = storedArtifact(row.artifact);
  if (artifact === undefined) return null;
  const category = row.category as EyeCategory;
  return {
    id: row.id, agent: row.agent, category, categoryLabel: EYE_CATEGORY_LABELS[category],
    priority: row.priority as EyePriority, question: row.question, detail: row.detail,
    options, artifact, status: row.status,
    seenAt: row.seen_at, answeredAt: row.answered_at, createdAt: row.created_at,
    retiredAt, retiredBy, supersededBy, retireReason,
    answer: null, answerCount: 0, answersTruncated: false, revisionsTruncated: false, revisions: [],
  };
}

function rowToAnswer(row: unknown, options: EyeOption[]): EyeAnswerView | null {
  if (!isRecord(row)) return null;
  if (!Number.isInteger(row.revision) || (row.revision as number) < 1) return null;
  if (!isOptText(row.choice, 200) || !isOptText(row.free_text, 8000) || !isOptText(row.explanation, 8000)) return null;
  if (typeof row.assistance !== "string" || !(EYE_ASSISTANCE as readonly string[]).includes(row.assistance)) return null;
  if (!isTime(row.created_at)) return null;
  const choice = row.choice as string | null;
  return {
    revision: row.revision as number,
    choice,
    choiceLabel: choice ? (options.find((o) => o.id === choice)?.label ?? eyeBuiltinChoiceLabel(choice)) : null,
    freeText: row.free_text as string | null,
    explanation: row.explanation as string | null,
    assistance: row.assistance as EyeAssistance,
    createdAt: row.created_at,
  };
}

function rowToRevision(row: unknown): EyeRevisionView | null {
  if (!isRecord(row)) return null;
  if (!Number.isInteger(row.revision) || (row.revision as number) < 1) return null;
  if (!isText(row.agent, 100) || !isText(row.body, 8000) || !isOptText(row.ref, 500)) return null;
  if (!isTime(row.created_at)) return null;
  return {
    revision: row.revision as number, agent: row.agent, body: row.body,
    ref: row.ref as string | null, createdAt: row.created_at,
  };
}

/**
 * Fold item + answer + revision rows into queue views. Returns null when
 * any row is malformed: the surface hides rather than guesses (the same
 * rule the scenario inbox follows).
 */
export interface EyeCoverage {
  answersTruncated?: boolean;
  revisionsTruncated?: boolean;
}

export function foldEyeItems(
  itemRows: unknown, answerRows: unknown, revisionRows: unknown,
  coverage?: ReadonlyMap<string, EyeCoverage>,
): EyeItemView[] | null {
  if (!Array.isArray(itemRows) || !Array.isArray(answerRows) || !Array.isArray(revisionRows)) return null;
  const byId = new Map<string, EyeItemView>();
  for (const row of itemRows) {
    const item = rowToEyeItem(row);
    if (!item || byId.has(item.id)) return null;
    byId.set(item.id, item);
  }
  const answersByItem = new Map<string, EyeAnswerView[]>();
  for (const row of answerRows) {
    if (!isRecord(row) || typeof row.item_id !== "string") return null;
    const item = byId.get(row.item_id);
    if (!item) continue; // an answer for an item outside this page of results
    const answer = rowToAnswer(row, item.options);
    if (!answer) return null;
    const list = answersByItem.get(item.id) ?? [];
    list.push(answer);
    answersByItem.set(item.id, list);
  }
  for (const row of revisionRows) {
    if (!isRecord(row) || typeof row.item_id !== "string") return null;
    const item = byId.get(row.item_id);
    if (!item) continue;
    const revision = rowToRevision(row);
    if (!revision) return null;
    item.revisions.push(revision);
  }
  for (const item of byId.values()) {
    const answers = (answersByItem.get(item.id) ?? []).sort((a, b) => a.revision - b.revision);
    item.answerCount = answers.length;
    item.answer = answers.length ? answers[answers.length - 1] : null;
    item.revisions.sort((a, b) => a.revision - b.revision);
    const cov = coverage?.get(item.id);
    if (cov?.answersTruncated) item.answersTruncated = true;
    if (cov?.revisionsTruncated) item.revisionsTruncated = true;
  }
  return [...byId.values()];
}

/** Awaiting first (blocking, then normal, then whenever; oldest first
 *  inside a priority), answered after (most recently answered first),
 *  retired last (most recently retired first): retired questions are out
 *  of the queue but stay in the record with their history. */
export function sortEyeQueue(items: readonly EyeItemView[]): EyeItemView[] {
  const awaiting = items.filter((i) => i.status === "awaiting");
  const answered = items.filter((i) => i.status === "answered");
  const retired = items.filter((i) => i.status === "retired");
  awaiting.sort((a, b) =>
    EYE_PRIORITY_RANK[a.priority] - EYE_PRIORITY_RANK[b.priority]
    || a.createdAt.localeCompare(b.createdAt)
    || a.id.localeCompare(b.id));
  answered.sort((a, b) =>
    (b.answeredAt ?? b.createdAt).localeCompare(a.answeredAt ?? a.createdAt)
    || a.id.localeCompare(b.id));
  retired.sort((a, b) =>
    (b.retiredAt ?? b.createdAt).localeCompare(a.retiredAt ?? a.createdAt)
    || a.id.localeCompare(b.id));
  return [...awaiting, ...answered, ...retired];
}

/** View-time resolution of one picture on an item card, reported by the
 *  image component as it resolves a fresh signed URL and loads (or fails). */
export type EyeImageResolution = "pending" | "viewable" | "failed";

/**
 * The corrected EYE picture rule (MogSort ux/2026-12-18-eye-picture-regression.md):
 * a picture_verdict item is judgeable only when its picture is actually
 * viewable — attached is not enough. Stored pictures must ALL have resolved
 * viewable (a multi-image item is judged on the whole set, so one failed or
 * still-loading picture withholds the verdicts); a public imageUrl counts
 * once it has loaded; and an artifact with no picture at all is never
 * judgeable. `resolutions` is keyed by storagePath for stored pictures and
 * by the URL itself for a public imageUrl; anything unreported is pending.
 * The built-in cant-tell / picture-unavailable paths are NOT gated by this —
 * they stay available precisely for the not-viewable case.
 */
export function pictureVerdictViewable(
  artifact: EyeArtifact | null,
  resolutions: Readonly<Record<string, EyeImageResolution>>,
): boolean {
  if (!artifact) return false;
  if (artifact.images && artifact.images.length > 0) {
    return artifact.images.every((image) => resolutions[image.storagePath] === "viewable");
  }
  if (artifact.imageUrl) return resolutions[artifact.imageUrl] === "viewable";
  return false;
}

/** Items Chris has not seen yet (an item stops being new once opened or answered). */
export function unseenCount(items: readonly EyeItemView[]): number {
  return items.filter((i) => i.seenAt === null).length;
}

/** Queue grouped by category, in vocabulary order, empty groups omitted. */
export function groupEyeQueue(items: readonly EyeItemView[]): { category: EyeCategory; label: string; items: EyeItemView[] }[] {
  const sorted = sortEyeQueue(items);
  return EYE_CATEGORIES
    .map((category) => ({
      category,
      label: EYE_CATEGORY_LABELS[category],
      items: sorted.filter((i) => i.category === category),
    }))
    .filter((group) => group.items.length > 0);
}

export function rowToEyeChange(row: unknown): EyeChangeView | null {
  if (!isRecord(row)) return null;
  if (!isText(row.id, 200) || !isText(row.agent, 100) || !isText(row.title, 500)) return null;
  if (!isOptText(row.body, 8000) || !isOptText(row.ref, 1000) || !isOptText(row.eye_item_id, 200)) return null;
  if (row.ref_kind !== null && row.ref_kind !== undefined
    && (typeof row.ref_kind !== "string" || !(EYE_REF_KINDS as readonly string[]).includes(row.ref_kind))) return null;
  if (!isTime(row.created_at)) return null;
  return {
    id: row.id, agent: row.agent, title: row.title,
    body: row.body as string | null,
    refKind: (row.ref_kind as EyeRefKind | null) ?? null,
    ref: row.ref as string | null,
    eyeItemId: row.eye_item_id as string | null,
    createdAt: row.created_at,
  };
}

export interface EyeFeedEntry {
  key: string;
  kind: "change" | "revision";
  title: string;
  body: string | null;
  agent: string;
  /** "pr mogmine#390"-style reference text, or a revision's free ref. */
  refLabel: string | null;
  eyeItemId: string | null;
  /** The question of the linked item, so the board reads as a story. */
  eyeQuestion: string | null;
  createdAt: string;
}

/**
 * The What-changed board: posted change notices merged with the revisions
 * agents recorded against items, newest first — what he said, and what the
 * software did about it, in one place.
 */
export function eyeFeedEntries(items: readonly EyeItemView[], changes: readonly EyeChangeView[]): EyeFeedEntry[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const entries: EyeFeedEntry[] = [];
  for (const change of changes) {
    entries.push({
      key: `change:${change.id}`,
      kind: "change",
      title: change.title,
      body: change.body,
      agent: change.agent,
      refLabel: change.ref ? (change.refKind ? `${change.refKind} ${change.ref}` : change.ref) : null,
      eyeItemId: change.eyeItemId,
      eyeQuestion: change.eyeItemId ? (byId.get(change.eyeItemId)?.question ?? null) : null,
      createdAt: change.createdAt,
    });
  }
  for (const item of items) {
    for (const revision of item.revisions) {
      entries.push({
        key: `revision:${item.id}:${revision.revision}`,
        kind: "revision",
        title: item.question,
        body: revision.body,
        agent: revision.agent,
        refLabel: revision.ref,
        eyeItemId: item.id,
        eyeQuestion: item.question,
        createdAt: revision.createdAt,
      });
    }
  }
  entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.key.localeCompare(b.key));
  return entries;
}

/** Bulletin board: newest first. Null when any row is malformed. */
export function foldEyeChanges(rows: unknown): EyeChangeView[] | null {
  if (!Array.isArray(rows)) return null;
  const changes: EyeChangeView[] = [];
  for (const row of rows) {
    const change = rowToEyeChange(row);
    if (!change) return null;
    changes.push(change);
  }
  changes.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return changes;
}

// ---- Slideshow decks -------------------------------------------------------

/** One slide's place in a deck: the set prefix and slide number parsed from
 *  an item id ending in -NN (q7-pic150-07 -> set "q7-pic150", slide 7).
 *  Ids without a trailing -NN are not slides. */
export function eyeSlideRef(id: string): { setId: string; slide: number } | null {
  const match = /^(.*)-(\d+)$/.exec(id);
  if (!match || match[1].length === 0) return null;
  return { setId: match[1], slide: Number.parseInt(match[2], 10) };
}

export interface EyeSlideshow {
  setId: string;
  /** Plain-words deck title: the question the first slide asks. */
  title: string;
  slides: EyeItemView[];
  awaitingCount: number;
}

/**
 * Group items into slideshow decks by the Define's documented default
 * (MogSort ux/2026-12-22-slideshow-surface-define.md): items sharing the id
 * prefix before the final -NN form one deck, ordered by that number. A
 * prefix with a single item is not a deck. Decks are ordered by their
 * earliest slide's position in the given order; slides are in numeric
 * order regardless of input order.
 */
export function groupEyeSlideshows(items: readonly EyeItemView[]): EyeSlideshow[] {
  const bySet = new Map<string, { slide: number; item: EyeItemView; index: number }[]>();
  items.forEach((item, index) => {
    const ref = eyeSlideRef(item.id);
    if (!ref) return;
    const list = bySet.get(ref.setId) ?? [];
    list.push({ slide: ref.slide, item, index });
    bySet.set(ref.setId, list);
  });
  const decks: { firstIndex: number; deck: EyeSlideshow }[] = [];
  for (const [setId, entries] of bySet) {
    if (entries.length < 2) continue;
    entries.sort((a, b) => a.slide - b.slide || a.item.id.localeCompare(b.item.id));
    const slides = entries.map((e) => e.item);
    decks.push({
      firstIndex: Math.min(...entries.map((e) => e.index)),
      deck: {
        setId,
        title: slides[0].question,
        slides,
        awaitingCount: slides.filter((s) => s.status === "awaiting").length,
      },
    });
  }
  decks.sort((a, b) => a.firstIndex - b.firstIndex || a.deck.setId.localeCompare(b.deck.setId));
  return decks.map((d) => d.deck);
}

/**
 * Swipe-as-answer (Chris, 2026-12-22 19:16 CT; MogSort coordination
 * 2026-12-22-1922-slideshow-swipe-addendum.md): in a deck, a swipe IS the
 * answer — right records the affirmative option, left the negative one.
 * The affirmative/negative pair is found by option id or label ("yes" /
 * "no"); when the item carries exactly two options and neither is named
 * that way, position decides (first = affirmative, second = negative),
 * matching the order the options are presented. Anything else returns
 * null: the swipe does nothing and the buttons remain the way to answer.
 * Built-in picture choices (can't tell / picture unavailable) are never
 * swipe answers — a swipe is a verdict on a picture he can see.
 */
export function eyeSwipeChoice(
  item: EyeItemView,
  direction: "left" | "right",
): string | null {
  const options = item.options;
  if (options.length === 0) return null;
  const named = (words: string[]) =>
    options.find((o) => words.includes(o.id.trim().toLowerCase())
      || words.includes(o.label.trim().toLowerCase()));
  const yes = named(["yes", "affirmative"]);
  const no = named(["no", "negative"]);
  if (direction === "right") {
    if (yes) return yes.id;
    if (no && options.length === 2) return options.find((o) => o.id !== no.id)!.id;
    return options.length === 2 ? options[0].id : null;
  }
  if (no) return no.id;
  if (yes && options.length === 2) return options.find((o) => o.id !== yes.id)!.id;
  return options.length === 2 ? options[1].id : null;
}

/** Horizontal swipe distance (px) that counts as an answer rather than a
 *  scroll or a tap; vertical-dominant movement never answers. */
export const EYE_SWIPE_MIN_PX = 48;

export function eyeSwipeDirection(
  dx: number,
  dy: number,
): "left" | "right" | null {
  if (Math.abs(dx) < EYE_SWIPE_MIN_PX) return null;
  if (Math.abs(dy) > Math.abs(dx)) return null;
  return dx > 0 ? "right" : "left";
}
