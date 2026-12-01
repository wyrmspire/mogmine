// W12 learning loop: a month objective or week focus. Progress is computed from existing records, never stored as
// counters. Frozen contract: docs/33 §4. Synced as `mogmine_goals`; archives, never deletes.
import { isTradeOrigin, type TradeOrigin } from "./agent/provenance.ts";
import {
  accept, checkRefs, checkText, isObject, isoInstant, isRecordId, refuse, type Checked, type RecordRef,
} from "./record-ref.ts";

export const GOAL_HORIZONS = ["month", "week"] as const;
export const GOAL_STATUSES = ["active", "done", "dropped"] as const;
export const GOAL_TARGET_KINDS = ["practice_reps", "reviewed_sessions", "drills", "playbook_trades", "custom"] as const;
export type GoalHorizon = (typeof GOAL_HORIZONS)[number];
export type GoalStatus = (typeof GOAL_STATUSES)[number];
export type GoalTargetKind = (typeof GOAL_TARGET_KINDS)[number];

export const GOAL_LIMITS = { title: 200, description: 5000, targets: 10, links: 50, label: 200, reviewText: 5000 } as const;

export type GoalTarget = {
  kind: GoalTargetKind;
  /** Positive integer. */
  target: number;
  account_id?: string | null;
  playbook_id?: string | null;
  /** Required for `custom`. */
  label?: string;
};

export interface GoalReview { saved_at: string; went_well: string; to_improve: string; next_focus: string }

export interface Goal {
  id: string;
  user_id: string;
  horizon: GoalHorizon;
  /** `YYYY-MM` for a month, ISO week `YYYY-Www` for a week. */
  period: string;
  title: string;
  description?: string;
  status: GoalStatus;
  parent_goal_id?: string | null;
  targets: GoalTarget[];
  links: RecordRef[];
  review?: GoalReview | null;
  created_by?: TradeOrigin;
  created_at: string;
  updated_at: string;
  archived?: boolean;
}

/** An ISO year has 53 weeks when 1 Jan is a Thursday, or a Wednesday in a leap year. */
function isoWeeksInYear(year: number): number {
  const jan1 = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return jan1 === 4 || (leap && jan1 === 3) ? 53 : 52;
}

/** True when `period` is a valid period for `horizon`: `2026-12` for a month, `2026-W49` for a week. */
export function isGoalPeriod(horizon: GoalHorizon, period: unknown): period is string {
  if (typeof period !== "string") return false;
  if (horizon === "month") return /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && !period.startsWith("0000");
  const match = /^(\d{4})-W(\d{2})$/.exec(period);
  if (!match || match[1] === "0000") return false;
  const week = Number(match[2]);
  return week >= 1 && week <= isoWeeksInYear(Number(match[1]));
}

function checkTargets(value: unknown): Checked<GoalTarget[]> {
  if (value === undefined || value === null) return accept([]);
  if (!Array.isArray(value)) return refuse("targets must be a list.");
  if (value.length > GOAL_LIMITS.targets) return refuse(`targets is limited to ${GOAL_LIMITS.targets}.`);
  const out: GoalTarget[] = [];
  for (const item of value) {
    if (!isObject(item)) return refuse("Each target must be an object.");
    const kind = GOAL_TARGET_KINDS.find((candidate) => candidate === item.kind);
    if (!kind) return refuse(`target kind must be one of ${GOAL_TARGET_KINDS.join(", ")}.`);
    if (typeof item.target !== "number" || !Number.isSafeInteger(item.target) || item.target < 1) return refuse("target must be a positive whole number.");
    const target: GoalTarget = { kind, target: item.target };
    for (const field of ["account_id", "playbook_id"] as const) {
      if (item[field] == null) continue;
      if (!isRecordId(item[field])) return refuse(`${field} must be an id.`);
      target[field] = item[field];
    }
    const label = checkText(item.label, "label", GOAL_LIMITS.label);
    if (!label.ok) return label;
    if (kind === "custom" && !label.value) return refuse("A custom target needs a label.");
    if (label.value) target.label = label.value;
    out.push(target);
  }
  return accept(out);
}

function checkReview(value: unknown): Checked<GoalReview | null> {
  if (value === undefined || value === null) return accept(null);
  if (!isObject(value)) return refuse("review must be an object or null.");
  const saved_at = isoInstant(value.saved_at);
  if (!saved_at) return refuse("review.saved_at must be an ISO-8601 time.");
  const texts: string[] = [];
  for (const field of ["went_well", "to_improve", "next_focus"] as const) {
    const text = checkText(value[field], `review.${field}`, GOAL_LIMITS.reviewText);
    if (!text.ok) return text;
    texts.push(text.value);
  }
  return accept({ saved_at, went_well: texts[0], to_improve: texts[1], next_focus: texts[2] });
}

/** Validates one goal and says why it refuses. Over-long text and over-full lists are refused, never truncated. */
export function parseGoal(raw: unknown): Checked<Goal> {
  if (!isObject(raw)) return refuse("A goal must be an object.");
  const { id, user_id } = raw;
  if (!isRecordId(id) || !isRecordId(user_id)) return refuse("A goal needs an id and an owner.");
  const horizon = GOAL_HORIZONS.find((value) => value === raw.horizon);
  if (!horizon) return refuse(`horizon must be one of ${GOAL_HORIZONS.join(", ")}.`);
  if (!isGoalPeriod(horizon, raw.period)) return refuse(horizon === "month" ? "period must be a month like 2026-12." : "period must be an ISO week like 2026-W49.");
  const status = GOAL_STATUSES.find((value) => value === raw.status);
  if (!status) return refuse(`status must be one of ${GOAL_STATUSES.join(", ")}.`);
  const title = checkText(raw.title, "title", GOAL_LIMITS.title);
  if (!title.ok) return title;
  if (!title.value) return refuse("A goal needs a title.");
  const description = checkText(raw.description, "description", GOAL_LIMITS.description);
  if (!description.ok) return description;
  if (raw.parent_goal_id != null && (!isRecordId(raw.parent_goal_id) || raw.parent_goal_id === id)) return refuse("parent_goal_id must be the id of another goal.");
  const targets = checkTargets(raw.targets);
  if (!targets.ok) return targets;
  const links = checkRefs(raw.links, "links", GOAL_LIMITS.links);
  if (!links.ok) return links;
  const review = checkReview(raw.review);
  if (!review.ok) return review;
  const created_at = isoInstant(raw.created_at);
  const updated_at = isoInstant(raw.updated_at);
  if (!created_at || !updated_at || updated_at < created_at) return refuse("created_at and updated_at must be ISO-8601 times, updated_at not before created_at.");

  return accept({
    id, user_id, horizon, period: raw.period, title: title.value, ...(description.value ? { description: description.value } : {}),
    status, parent_goal_id: raw.parent_goal_id == null ? null : (raw.parent_goal_id as string), targets: targets.value,
    links: links.value, review: review.value, ...(isTradeOrigin(raw.created_by) ? { created_by: raw.created_by } : {}),
    created_at, updated_at, ...(raw.archived === true ? { archived: true } : {}),
  });
}

export function sanitizeGoal(raw: unknown): Goal | null {
  const parsed = parseGoal(raw);
  return parsed.ok ? parsed.value : null;
}

/** Valid goals from a stored list; bad or duplicate rows are dropped. */
export function sanitizeGoals(raw: unknown): Goal[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Goal>();
  for (const value of raw) {
    const goal = sanitizeGoal(value);
    if (goal && !byId.has(goal.id)) byId.set(goal.id, goal);
  }
  return [...byId.values()];
}
