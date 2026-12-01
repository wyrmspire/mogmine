import type { DailyReview } from "./daily-review.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import type { TradeRecord } from "./trades.ts";
import type { PersistedRun } from "./strategy-lab/persistence.ts";
import type { ResearchProject } from "./strategy-lab/projects.ts";

export type JournalTimelineKind = "plan" | "trade" | "practice-session" | "lab-run" | "lab-project" | "daily-review";
export type JournalWorkspace = "trading" | "practice" | "lab";

export interface JournalTimelineItem {
  kind: JournalTimelineKind;
  record_id: string;
  activity_at: string;
  market_at?: string | null;
  workspace: JournalWorkspace;
  account_id?: string | null;
  practice_session_id?: string | null;
  pass_id?: string | null;
  project_id?: string | null;
  title: string;
  summary: string;
}

export interface JournalTimelineInput {
  plans?: readonly PlanningSession[];
  trades?: readonly TradeRecord[];
  practiceSessions?: readonly PracticeSession[];
  runs?: readonly PersistedRun[];
  projects?: readonly ResearchProject[];
  reviews?: readonly DailyReview[];
}

const iso = (value: string | number | null | undefined): string | null => {
  if (value == null) return null;
  const time = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const text = (value: string | null | undefined, fallback: string) => value?.trim() || fallback;

export function buildJournalTimeline(input: JournalTimelineInput): JournalTimelineItem[] {
  const items: JournalTimelineItem[] = [];
  for (const plan of input.plans ?? []) {
    const activity = iso(plan.updated_at) ?? iso(plan.created_at);
    if (activity) items.push({ kind: "plan", record_id: plan.id, activity_at: activity, market_at: plan.session_date,
      workspace: plan.practice_session_id ? "practice" : "trading", account_id: plan.account_id ?? null,
      practice_session_id: plan.practice_session_id ?? null, pass_id: plan.practice_session_id ?? null,
      title: text(plan.name, "Trading plan"), summary: text(plan.observations, "Plan saved") });
  }
  for (const trade of input.trades ?? []) {
    const activity = iso(trade.exit_time) ?? iso(trade.entry_time);
    if (activity) items.push({ kind: "trade", record_id: trade.id, activity_at: activity, market_at: trade.entry_time,
      workspace: trade.practice_session_id ? "practice" : "trading", account_id: trade.account_id,
      practice_session_id: trade.practice_session_id ?? null, pass_id: trade.practice_session_id ?? null,
      title: `${trade.symbol} ${trade.direction}`, summary: trade.status === "closed" ? "Trade closed" : "Trade opened" });
  }
  for (const session of input.practiceSessions ?? []) {
    const activity = iso(session.updated_at) ?? iso(session.started_at);
    if (activity) items.push({ kind: "practice-session", record_id: session.id, activity_at: activity,
      market_at: session.cursor_time || session.market_date, workspace: "practice", account_id: session.account_id,
      practice_session_id: session.id, pass_id: session.id, title: session.title, summary: `Practice session · ${session.status}` });
  }
  for (const project of input.projects ?? []) {
    const activity = iso(project.updated_at);
    if (activity) items.push({ kind: "lab-project", record_id: project.id, activity_at: activity, workspace: "lab",
      project_id: project.id, title: project.name, summary: `Research project · ${project.status}` });
  }
  for (const run of input.runs ?? []) {
    const activity = iso(run.createdAt);
    if (activity) items.push({ kind: "lab-run", record_id: run.id, activity_at: activity, workspace: "lab",
      title: `Strategy run · ${run.recipeId}`, summary: "Strategy Lab run" });
  }
  for (const review of input.reviews ?? []) {
    const activity = iso(review.recorded_at);
    if (activity) items.push({ kind: "daily-review", record_id: review.id, activity_at: activity, market_at: review.session_date,
      workspace: review.practice_session_id ? "practice" : "trading", account_id: review.account_id,
      practice_session_id: review.practice_session_id ?? null, pass_id: review.practice_session_id ?? null,
      title: "Daily review", summary: text(review.lesson, `${review.status === "done" ? "Completed" : "Draft"} review`) });
  }
  return items.sort((a, b) => b.activity_at.localeCompare(a.activity_at) || a.record_id.localeCompare(b.record_id));
}
