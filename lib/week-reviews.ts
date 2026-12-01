// W13 (docs/34 P0-5): a weekly review is its own record, so it saves with no week goal. Synced as `mogmine_week_reviews`;
// archives, never deletes. One review per week per owner: the id is DERIVED from the week (`weekReviewId`), the sanitizer
// refuses any other id, and saving the same week again replaces the record (upsert by id; the table also has a unique
// (user_id, week) index). `goal_id` optionally points at the week goal the review was written against.
import { isTradeOrigin, type TradeOrigin } from "./agent/provenance.ts";
import { isGoalPeriod, type Goal } from "./goals.ts";
import { accept, checkRefs, checkText, isObject, isoInstant, isRecordId, refuse, type Checked, type RecordRef } from "./record-ref.ts";

export const WEEK_REVIEW_LIMITS = { text: 5000, notes: 20_000, refs: 50 } as const;

export interface WeekReview {
  /** Always `weekReviewId(week)`. */
  id: string;
  user_id: string;
  /** ISO week `YYYY-Www`. */
  week: string;
  went_well: string;
  to_improve: string;
  next_focus: string;
  notes: string;
  goal_id?: string | null;
  refs: RecordRef[];
  created_by?: TradeOrigin;
  created_at: string;
  updated_at: string;
  archived?: boolean;
}

export const weekReviewId = (week: string): string => `week-review-${week}`;

/** Validates one week review and says why it refuses. Over-long text and over-full lists are refused, never truncated. */
export function parseWeekReview(raw: unknown): Checked<WeekReview> {
  if (!isObject(raw)) return refuse("A week review must be an object.");
  const { id, user_id } = raw;
  if (!isRecordId(id) || !isRecordId(user_id)) return refuse("A week review needs an id and an owner.");
  if (!isGoalPeriod("week", raw.week)) return refuse("week must be an ISO week like 2026-W49.");
  if (id !== weekReviewId(raw.week)) return refuse(`id must be ${weekReviewId(raw.week)}: there is one review per week.`);
  const texts: string[] = [];
  for (const field of ["went_well", "to_improve", "next_focus"] as const) {
    const text = checkText(raw[field], field, WEEK_REVIEW_LIMITS.text);
    if (!text.ok) return text;
    texts.push(text.value);
  }
  const notes = checkText(raw.notes, "notes", WEEK_REVIEW_LIMITS.notes);
  if (!notes.ok) return notes;
  if (raw.goal_id != null && !isRecordId(raw.goal_id)) return refuse("goal_id must be the id of a goal or null.");
  const refs = checkRefs(raw.refs, "refs", WEEK_REVIEW_LIMITS.refs);
  if (!refs.ok) return refs;
  const created_at = isoInstant(raw.created_at);
  const updated_at = isoInstant(raw.updated_at);
  if (!created_at || !updated_at || updated_at < created_at) return refuse("created_at and updated_at must be ISO-8601 times, updated_at not before created_at.");
  return accept({
    id, user_id, week: raw.week, went_well: texts[0], to_improve: texts[1], next_focus: texts[2], notes: notes.value,
    goal_id: raw.goal_id == null ? null : (raw.goal_id as string), refs: refs.value,
    ...(isTradeOrigin(raw.created_by) ? { created_by: raw.created_by } : {}),
    created_at, updated_at, ...(raw.archived === true ? { archived: true } : {}),
  });
}

export function sanitizeWeekReview(raw: unknown): WeekReview | null {
  const parsed = parseWeekReview(raw);
  return parsed.ok ? parsed.value : null;
}

/** Valid week reviews from a stored list; bad or duplicate rows are dropped. */
export function sanitizeWeekReviews(raw: unknown): WeekReview[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, WeekReview>();
  for (const value of raw) {
    const review = sanitizeWeekReview(value);
    if (review && !byId.has(review.id)) byId.set(review.id, review);
  }
  return [...byId.values()];
}

/** The live review of a week, if any. */
export const reviewForWeek = (reviews: readonly WeekReview[], week: string): WeekReview | undefined =>
  reviews.find((review) => review.week === week && !review.archived);

export interface WeekReviewTexts { went_well: string; to_improve: string; next_focus: string; notes: string }

/** The review to save: replaces `existing` for the week (keeping its id and created_at) or starts one. Needs no goal. */
export function buildWeekReview(
  week: string, texts: WeekReviewTexts, existing: WeekReview | undefined, goal: Pick<Goal, "id"> | undefined, userId: string, now = new Date().toISOString(),
): WeekReview {
  const createdAt = existing?.created_at ?? now;
  return {
    id: weekReviewId(week), user_id: existing?.user_id ?? userId, week,
    went_well: texts.went_well.trim(), to_improve: texts.to_improve.trim(), next_focus: texts.next_focus.trim(), notes: texts.notes.trim(),
    goal_id: goal?.id ?? existing?.goal_id ?? null, refs: existing?.refs ?? [],
    ...(existing?.created_by ? { created_by: existing.created_by } : {}),
    created_at: createdAt, updated_at: now > createdAt ? now : createdAt,
  };
}

/** Initial texts for the editor: the stored review, else the legacy week-goal `review` (read-only migration), else empty. */
export function initialWeekTexts(review: WeekReview | undefined, goal: Goal | undefined): WeekReviewTexts {
  if (review) return { went_well: review.went_well, to_improve: review.to_improve, next_focus: review.next_focus, notes: review.notes };
  const legacy = goal?.review;
  return { went_well: legacy?.went_well ?? "", to_improve: legacy?.to_improve ?? "", next_focus: legacy?.next_focus ?? "", notes: "" };
}
