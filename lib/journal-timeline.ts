// The journal chronology: one derived list over plans, trades, Practice passes, Lab work, reviews and written entries.
// Order is by ACTUAL activity time (when the work was done). `market_at` is the replay/market moment, shown separately.
// Practice vs Trading comes from the account's classification; accounts that are unknown or unassigned stay "unassigned".
import { accountEnvironment, type TradingAccount } from "./accounts.ts";
import type { DailyReview } from "./daily-review.ts";
import type { CheckIn, JournalEntry, JournalEntryKind } from "./journal-entries.ts";
import { entryHref, LAB_HREF, planHref, PRACTICE_HREF, reviewDayHref, tradeHref } from "./journal-links.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import type { TradeRecord } from "./trades.ts";
import type { PersistedRun } from "./strategy-lab/persistence.ts";
import type { ResearchProject } from "./strategy-lab/projects.ts";

export type JournalTimelineKind = "plan" | "trade" | "practice-session" | "lab-run" | "lab-project" | "daily-review" | "journal-entry";
export type JournalWorkspace = "trading" | "practice" | "lab" | "unassigned";

export interface JournalTimelineItem {
  kind: JournalTimelineKind;
  record_id: string;
  /** When the work was actually done (ISO UTC). The sort key. */
  activity_at: string;
  /** The market moment it is about (replay time, trading day), when different from the clock. */
  market_at?: string | null;
  workspace: JournalWorkspace;
  account_id?: string | null;
  practice_session_id?: string | null;
  pass_id?: string | null;
  project_id?: string | null;
  title: string;
  summary: string;
  /** Canonical record in the app. */
  href: string;
  /** journal-entry items only. */
  entry?: { kind: JournalEntryKind; excerpt: string; check_in?: CheckIn; links: number; attachments: number; agent_written: boolean };
}

export interface JournalTimelineInput {
  plans?: readonly PlanningSession[];
  trades?: readonly TradeRecord[];
  practiceSessions?: readonly PracticeSession[];
  runs?: readonly PersistedRun[];
  projects?: readonly ResearchProject[];
  reviews?: readonly DailyReview[];
  entries?: readonly JournalEntry[];
  /** Needed to tell Practice from Trading. Without it every account-scoped record is unassigned. */
  accounts?: readonly TradingAccount[];
}

const iso = (value: string | number | null | undefined): string | null => {
  if (value == null) return null;
  const time = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const text = (value: string | null | undefined, fallback: string) => value?.trim() || fallback;
const excerpt = (body: string) => { const one = body.replace(/\s+/g, " ").trim(); return one.length > 160 ? `${one.slice(0, 157)}...` : one; };

export function buildJournalTimeline(input: JournalTimelineInput): JournalTimelineItem[] {
  const environments = new Map((input.accounts ?? []).map((account) => [account.id, accountEnvironment(account)] as const));
  const passes = new Map((input.practiceSessions ?? []).map((session) => [session.id, session] as const));
  const workspaceOf = (accountId: string | null | undefined): JournalWorkspace => (accountId ? environments.get(accountId) ?? "unassigned" : "unassigned");
  const items: JournalTimelineItem[] = [];

  for (const plan of input.plans ?? []) {
    const activity = iso(plan.created_at) ?? iso(plan.updated_at);
    if (activity) items.push({ kind: "plan", record_id: plan.id, activity_at: activity, market_at: plan.session_date,
      workspace: workspaceOf(plan.account_id), account_id: plan.account_id ?? null,
      practice_session_id: plan.practice_session_id ?? null, pass_id: plan.practice_session_id ?? null,
      title: text(plan.name, "Trading plan"), summary: text(plan.observations, "Plan saved"), href: planHref(plan.session_date, plan.id) });
  }
  for (const trade of input.trades ?? []) {
    const workspace = workspaceOf(trade.account_id);
    const pass = trade.practice_session_id ? passes.get(trade.practice_session_id) : undefined;
    // A Practice trade's own times are replay market times; the work was done while its pass was being worked.
    const activity = (workspace === "practice" && pass ? iso(pass.updated_at) ?? iso(pass.started_at) : null) ?? iso(trade.exit_time) ?? iso(trade.entry_time);
    if (activity) items.push({ kind: "trade", record_id: trade.id, activity_at: activity, market_at: trade.exit_time ?? trade.entry_time,
      workspace, account_id: trade.account_id, practice_session_id: trade.practice_session_id ?? null, pass_id: trade.practice_session_id ?? null,
      title: `${trade.symbol} ${trade.direction}`, summary: trade.status === "closed" ? "Trade closed" : "Trade opened", href: tradeHref(trade.id) });
  }
  for (const session of input.practiceSessions ?? []) {
    const activity = iso(session.updated_at) ?? iso(session.started_at);
    if (activity) items.push({ kind: "practice-session", record_id: session.id, activity_at: activity,
      market_at: session.cursor_time || session.market_date, workspace: workspaceOf(session.account_id), account_id: session.account_id,
      practice_session_id: session.id, pass_id: session.id, title: session.title, summary: `Practice session · ${session.status}`, href: PRACTICE_HREF });
  }
  for (const project of input.projects ?? []) {
    const activity = iso(project.updated_at);
    if (activity) items.push({ kind: "lab-project", record_id: project.id, activity_at: activity, workspace: "lab",
      project_id: project.id, title: project.name, summary: `Research project · ${project.status}`, href: LAB_HREF });
  }
  for (const run of input.runs ?? []) {
    const activity = iso(run.createdAt);
    if (activity) items.push({ kind: "lab-run", record_id: run.id, activity_at: activity, workspace: "lab",
      title: `Strategy run · ${run.recipeId}`, summary: "Strategy Lab run", href: LAB_HREF });
  }
  for (const review of input.reviews ?? []) {
    const activity = iso(review.recorded_at);
    if (activity) items.push({ kind: "daily-review", record_id: review.id, activity_at: activity, market_at: review.session_date,
      workspace: workspaceOf(review.account_id), account_id: review.account_id,
      practice_session_id: review.practice_session_id ?? null, pass_id: review.practice_session_id ?? null,
      title: "Daily review", summary: text(review.lesson, `${review.status === "done" ? "Completed" : "Draft"} review`), href: reviewDayHref(review.session_date) });
  }
  for (const entry of input.entries ?? []) {
    const activity = iso(entry.recorded_at);
    if (!activity || entry.archived) continue;
    items.push({ kind: "journal-entry", record_id: entry.id, activity_at: activity, market_at: entry.market_at ?? null, workspace: entry.workspace,
      account_id: entry.account_id ?? null, practice_session_id: entry.practice_session_id ?? null, pass_id: entry.practice_session_id ?? null,
      title: text(entry.title, entry.kind.replace("_", "-")), summary: excerpt(entry.body), href: entryHref(entry.id),
      entry: { kind: entry.kind, excerpt: excerpt(entry.body), ...(entry.check_in ? { check_in: entry.check_in } : {}), links: entry.refs.length,
        attachments: entry.attachment_ids.length, agent_written: entry.created_by?.actor === "agent" } });
  }
  return items.sort((a, b) => b.activity_at.localeCompare(a.activity_at) || a.record_id.localeCompare(b.record_id));
}

/** Timeline filters: by workspace and (for entries) kind. A kind filter shows entries of that kind only. */
export function filterJournalTimeline(items: readonly JournalTimelineItem[], filter: { workspace?: JournalWorkspace | "all"; entryKind?: JournalEntryKind | "all" }): JournalTimelineItem[] {
  return items.filter((item) => (!filter.workspace || filter.workspace === "all" || item.workspace === filter.workspace)
    && (!filter.entryKind || filter.entryKind === "all" || item.entry?.kind === filter.entryKind));
}
