// W12 Development (RM-P13): goal progress and weekly evidence, computed from existing records only (docs/33 §4).
// Pure: no React, no storage. Periods are calendar labels in America/Chicago; progress is never stored as a counter.
//
// Actual time: see lib/activity-time.ts. Practice trades are dated by when the work was done (`recorded_at`, else the
// pass's `started_at`), never by the replayed market day. Market dates stay available on evidence items for display.
// Honest counts (W13 P0-2): practice_reps counts only trades on an existing, unarchived pass of a Practice account;
// playbook_trades never mixes environments (see countTarget).
import { accountEnvironment, type TradingAccount } from "./accounts.ts";
import type { DailyReview } from "./daily-review.ts";
import type { DrillRecord } from "./drills.ts";
import type { Goal, GoalHorizon, GoalTarget, GoalTargetKind } from "./goals.ts";
import type { JournalEntry } from "./journal-entries.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import { chicagoDate, passActivityAt, passOfTrade, planActivityAt, tradeActivityDay } from "./activity-time.ts";
import { offsetSessionDate, sessionDate, sessionWeekMonday } from "./session.ts";

export { chicagoDate };
import type { TradeRecord } from "./trades.ts";

export const PROGRESS_ZONE = "America/Chicago";
export type DateRange = { start: string; end: string };
type ProgressTrade = TradeRecord & { practice_session_id?: string | null };

const pad = (value: number) => String(value).padStart(2, "0");

export function monthId(date: string): string {
  return date.slice(0, 7);
}

/** ISO week id (`2026-W49`, Monday start) of a `YYYY-MM-DD` calendar date. */
export function weekIdOf(date: string): string {
  const thursday = offsetSessionDate(sessionWeekMonday(date), 3);
  const year = Number(thursday.slice(0, 4));
  const week1Monday = sessionWeekMonday(`${year}-01-04`);
  const week = Math.round((Date.parse(`${sessionWeekMonday(date)}T00:00:00Z`) - Date.parse(`${week1Monday}T00:00:00Z`)) / (7 * 86_400_000)) + 1;
  return `${year}-W${pad(week)}`;
}

export function currentMonthId(now: string | number | Date = Date.now()): string {
  return monthId(chicagoDate(now) ?? "1970-01-01");
}

export function currentWeekId(now: string | number | Date = Date.now()): string {
  return weekIdOf(chicagoDate(now) ?? "1970-01-05");
}

/** First and last calendar day of a month id; null when malformed. */
export function monthRange(id: string): DateRange | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(id);
  if (!match) return null;
  const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { start: `${id}-01`, end: `${id}-${pad(last)}` };
}

/** Monday and Sunday of an ISO week id; null when malformed. */
export function weekRange(id: string): DateRange | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(id);
  if (!match) return null;
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  const start = offsetSessionDate(sessionWeekMonday(`${match[1]}-01-04`), (week - 1) * 7);
  return weekIdOf(start) === id ? { start, end: offsetSessionDate(start, 6) } : null;
}

export function periodRange(horizon: GoalHorizon, period: string): DateRange | null {
  return horizon === "month" ? monthRange(period) : weekRange(period);
}

/** The week id `delta` weeks away (negative for earlier). */
export function shiftWeekId(id: string, delta: number): string {
  const range = weekRange(id);
  return range ? weekIdOf(offsetSessionDate(range.start, delta * 7)) : id;
}

export function shiftMonthId(id: string, delta: number): string {
  const [year, month] = id.split("-").map(Number);
  const at = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
}

/** The weeks that overlap a month, as ids, in order. */
export function weeksOfMonth(id: string): string[] {
  const range = monthRange(id);
  if (!range) return [];
  const out: string[] = [];
  for (let day = sessionWeekMonday(range.start); day <= range.end; day = offsetSessionDate(day, 7)) out.push(weekIdOf(day));
  return out;
}

export function sevenDays(range: DateRange): string[] {
  return Array.from({ length: 7 }, (_, index) => offsetSessionDate(range.start, index));
}

const inRange = (day: string | null, range: DateRange) => day !== null && day >= range.start && day <= range.end;

export interface ProgressData {
  trades: readonly ProgressTrade[];
  accounts: readonly TradingAccount[];
  reviews: readonly DailyReview[];
  drills: readonly DrillRecord[];
  passes: readonly PracticeSession[];
}

/** The calendar day a trade counts for: its activity day (lib/activity-time.ts). */
export function tradeActualDay(trade: ProgressTrade, passes: readonly PracticeSession[]): string | null {
  return tradeActivityDay(trade, passes);
}

function practiceAccountIds(accounts: readonly TradingAccount[]): Set<string> {
  return new Set(accounts.filter((account) => accountEnvironment(account) === "practice").map((account) => account.id));
}

export interface TargetProgress {
  target: GoalTarget;
  kind: GoalTargetKind;
  /** Null for a manual `custom` target. */
  count: number | null;
  goal: number;
  /** 0..1, capped; 0 for manual. */
  fraction: number;
  met: boolean;
  manual: boolean;
  label: string;
  /** playbook_trades without an account only: the Practice count, kept apart from `count` (Trading only). */
  practice_count?: number;
}

export const TARGET_KIND_LABELS: Record<GoalTargetKind, string> = {
  practice_reps: "Practice reps", reviewed_sessions: "Reviewed sessions", drills: "Drills", playbook_trades: "Playbook trades", custom: "Custom",
};

const inEnvironment = (trade: ProgressTrade, practice: Set<string>, wantPractice: boolean) =>
  (trade.account_id !== null && practice.has(trade.account_id)) === wantPractice;

function countTarget(target: GoalTarget, range: DateRange, data: ProgressData): { count: number | null; practice_count?: number } {
  const practice = practiceAccountIds(data.accounts);
  const day = (trade: ProgressTrade) => inRange(tradeActualDay(trade, data.passes), range);
  switch (target.kind) {
    case "practice_reps": {
      // Qualifying work only: a trade linked to a pass that exists, is not archived, on a Practice account.
      // Unlinked Practice-account trades do not count.
      const live = new Set(data.passes.filter((pass) => pass.status !== "archived").map((pass) => pass.id));
      const count = data.trades.filter((trade) => {
        if (trade.account_id === null || !practice.has(trade.account_id)) return false;
        if (target.account_id && trade.account_id !== target.account_id) return false;
        const pass = passOfTrade(trade, data.passes);
        return !!pass && live.has(pass.id) && day(trade);
      }).length;
      return { count };
    }
    case "reviewed_sessions":
      return { count: data.reviews.filter((review) => review.status === "done" && (!target.account_id || review.account_id === target.account_id)
        && inRange(chicagoDate(review.recorded_at), range)).length };
    case "drills":
      return { count: data.drills.filter((drill) => inRange(chicagoDate(drill.answered_at), range)).length };
    case "playbook_trades": {
      // Never mixes environments. With an account: that account's environment only. Without: Trading only, and the
      // Practice count is reported separately so the UI can show it without encouraging extra live trades.
      const matching = data.trades.filter((trade) => !!target.playbook_id && trade.playbook_id === target.playbook_id && day(trade));
      if (target.account_id) return { count: matching.filter((trade) => trade.account_id === target.account_id).length };
      return { count: matching.filter((trade) => inEnvironment(trade, practice, false)).length, practice_count: matching.filter((trade) => inEnvironment(trade, practice, true)).length };
    }
    default:
      return { count: null };
  }
}

/** Progress of each target of a goal, from the records in its period. */
export function goalProgress(goal: Pick<Goal, "horizon" | "period" | "targets">, data: ProgressData): TargetProgress[] {
  const range = periodRange(goal.horizon, goal.period);
  return goal.targets.map((target) => {
    const { count, practice_count } = range ? countTarget(target, range, data) : { count: null, practice_count: undefined };
    const manual = target.kind === "custom";
    return {
      target, kind: target.kind, count, goal: target.target, manual,
      fraction: count === null ? 0 : Math.min(1, count / target.target),
      met: count !== null && count >= target.target,
      label: manual ? target.label ?? "Custom" : TARGET_KIND_LABELS[target.kind],
      ...(practice_count !== undefined ? { practice_count } : {}),
    };
  });
}

/** Share of countable targets that are met, 0..1; null when nothing is countable. */
export function goalCompletion(progress: readonly TargetProgress[]): number | null {
  const counted = progress.filter((item) => !item.manual);
  return counted.length === 0 ? null : counted.filter((item) => item.met).length / counted.length;
}

export interface DayEvidence {
  date: string;
  reviews: DailyReview[];
  tradingTrades: ProgressTrade[];
  practiceTrades: ProgressTrade[];
  plans: PlanningSession[];
  passes: PracticeSession[];
  journal: JournalEntry[];
  /** Market (replay) date by record id, for Practice trades and passes grouped under a different actual day. */
  market_dates: Record<string, string>;
}

export interface WeekEvidenceData extends ProgressData {
  plans: readonly PlanningSession[];
  journal?: readonly JournalEntry[];
}

/** What happened on each calendar day of an ISO week. Each record appears under one day only. */
export function weekEvidence(weekId: string, data: WeekEvidenceData): DayEvidence[] {
  const range = weekRange(weekId);
  if (!range) return [];
  const practice = practiceAccountIds(data.accounts);
  const days = sevenDays(range).map<DayEvidence>((date) => ({ date, reviews: [], tradingTrades: [], practiceTrades: [], plans: [], passes: [], journal: [], market_dates: {} }));
  const at = (day: string | null) => days.find((entry) => entry.date === day);
  // Practice-linked reviews and plans are grouped by when they were done; others by their trading date.
  for (const review of data.reviews) at(review.practice_session_id ? chicagoDate(review.recorded_at) : review.session_date)?.reviews.push(review);
  for (const plan of data.plans) if (!plan.archived) at(plan.practice_session_id ? chicagoDate(planActivityAt(plan)) : plan.session_date)?.plans.push(plan);
  for (const pass of data.passes) {
    if (pass.status === "archived") continue;
    const day = at(chicagoDate(passActivityAt(pass)));
    if (day) { day.passes.push(pass); if (pass.market_date) day.market_dates[pass.id] = pass.market_date; }
  }
  for (const entry of data.journal ?? []) if (!entry.archived) at(chicagoDate(entry.recorded_at))?.journal.push(entry);
  for (const trade of data.trades) {
    const day = at(tradeActualDay(trade, data.passes));
    if (!day) continue;
    if (trade.account_id !== null && practice.has(trade.account_id)) {
      day.practiceTrades.push(trade);
      day.market_dates[trade.id] = sessionDate(trade.entry_time);
    } else day.tradingTrades.push(trade);
  }
  return days;
}
