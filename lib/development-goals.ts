// W12 Development: pure builders for the goals the Development screens write. Goals are saved through
// lib/goals-store.ts; progress is computed in development-progress.ts and never stored.
import type { Goal, GoalHorizon, GoalReview, GoalTarget } from "./goals.ts";
import { parseGoal } from "./goals.ts";
import { DEFAULT_OWNER_USER_ID } from "./trades.ts";
import { shiftMonthId, shiftWeekId } from "./development-progress.ts";

export interface GoalDraft {
  title: string;
  description: string;
  targets: GoalTarget[];
  links: Goal["links"];
}

export const emptyDraft = (): GoalDraft => ({ title: "", description: "", targets: [], links: [] });

export function draftOf(goal: Goal): GoalDraft {
  return { title: goal.title, description: goal.description ?? "", targets: goal.targets.map((target) => ({ ...target })), links: goal.links.map((link) => ({ ...link })) };
}

/** The live goals of a horizon and period, newest first. Archived goals are history, not live. */
export function goalsFor(goals: readonly Goal[], horizon: GoalHorizon, period: string): Goal[] {
  return goals.filter((goal) => !goal.archived && goal.horizon === horizon && goal.period === period)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function newGoal(horizon: GoalHorizon, period: string, draft: GoalDraft, parentGoalId: string | null, now = new Date().toISOString()): Goal {
  return {
    id: `goal-${crypto.randomUUID()}`, user_id: DEFAULT_OWNER_USER_ID, horizon, period, title: draft.title.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}), status: "active", parent_goal_id: parentGoalId,
    targets: draft.targets, links: draft.links, review: null, created_at: now, updated_at: now,
  };
}

/** The goal with an edited draft, a new status or a review. `updated_at` never goes backwards. */
export function changeGoal(goal: Goal, patch: Partial<GoalDraft> & { status?: Goal["status"]; review?: GoalReview | null }, now = new Date().toISOString()): Goal {
  const { description, ...rest } = patch;
  const next: Goal = { ...goal, ...rest, updated_at: now > goal.created_at ? now : goal.created_at };
  if (description !== undefined) {
    if (description.trim()) next.description = description.trim();
    else delete next.description;
  }
  if (patch.title !== undefined) next.title = patch.title.trim();
  return next;
}

export const isValidGoal = (goal: Goal): { ok: true } | { ok: false; message: string } => {
  const parsed = parseGoal(goal);
  return parsed.ok ? { ok: true } : { ok: false, message: parsed.message };
};

/** Next week's focus, prefilled from the review's "next focus" and the week's targets. Same parent month when it still covers it. */
export function nextWeekDraft(week: Goal, nextFocus: string): { period: string; draft: GoalDraft; parentGoalId: string | null } {
  return {
    period: shiftWeekId(week.period, 1),
    draft: { title: nextFocus.trim().slice(0, 200) || week.title, description: "", targets: week.targets.filter((t) => t.kind !== "custom").map((t) => ({ ...t })), links: week.links.map((l) => ({ ...l })) },
    parentGoalId: week.parent_goal_id ?? null,
  };
}

export { shiftMonthId };
