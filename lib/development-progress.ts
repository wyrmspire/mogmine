// W12 Development (RM-P13): goal progress and weekly evidence, computed from existing records only (docs/33 §4).
// Pure: no React, no storage. Periods are calendar labels in America/Chicago; progress is never stored as a counter.
//
// Actual time: Trades carry only a market `entry_time`, which for Practice is the replayed day, not the day the
// trader did the work. A trade linked to a Practice pass is dated by the pass's `started_at` (the day the work
// began); an unlinked trade falls back to its `entry_time`. Reviews, drills and journal entries use their own
// wall-clock stamps (`recorded_at`, `answered_at`).
import { accountEnvironment, type TradingAccount } from "./accounts.ts";
import type { DailyReview } from "./daily-review.ts";
import type { DrillRecord } from "./drills.ts";
import type { Goal, GoalHorizon, GoalTarget, GoalTargetKind } from "./goals.ts";
import type { JournalEntry } from "./journal-entries.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import { offsetSessionDate, sessionDate, sessionWeekMonday } from "./session.ts";
import type { TradeRecord } from "./trades.ts";

export const PROGRESS_ZONE = "America/Chicago";
export type DateRange = { start: string; end: string };
type ProgressTrade = TradeRecord & { practice_session_id?: string | null };

const chicagoDay = new Intl.DateTimeFormat("en-CA", { timeZone: PROGRESS_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The Chicago calendar date (`YYYY-MM-DD`) of an instant; null when the instant is not a date. */
export function chicagoDate(instant: string | number | Date): string | null {
  const ms = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
  return Number.isFinite(ms) ? chicagoDay.format(ms) : null;
}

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

/** The calendar day a trade counts for. See the module note on actual time. */
export function tradeActualDay(trade: ProgressTrade, passes: readonly PracticeSession[]): string | null {
  const pass = passes.find((candidate) => (trade.practice_session_id ? candidate.id === trade.practice_session_id : candidate.trade_ids.includes(trade.id)));
  return chicagoDate(pass ? pass.started_at : trade.entry_time);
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
}

export const TARGET_KIND_LABELS: Record<GoalTargetKind, string> = {
  practice_reps: "Practice reps", reviewed_sessions: "Reviewed sessions", drills: "Drills", playbook_trades: "Playbook trades", custom: "Custom",
};

function countTarget(target: GoalTarget, range: DateRange, data: ProgressData): number | null {
  switch (target.kind) {
    case "practice_reps": {
      const practice = practiceAccountIds(data.accounts);
      return data.trades.filter((trade) => trade.account_id !== null && practice.has(trade.account_id)
        && (!target.account_id || trade.account_id === target.account_id) && inRange(tradeActualDay(trade, data.passes), range)).length;
    }
    case "reviewed_sessions":
      return data.reviews.filter((review) => review.status === "done" && (!target.account_id || review.account_id === target.account_id)
        && inRange(chicagoDate(review.recorded_at), range)).length;
    case "drills":
      return data.drills.filter((drill) => inRange(chicagoDate(drill.answered_at), range)).length;
    case "playbook_trades":
      return data.trades.filter((trade) => !!target.playbook_id && trade.playbook_id === target.playbook_id
        && (!target.account_id || trade.account_id === target.account_id) && inRange(tradeActualDay(trade, data.passes), range)).length;
    default:
      return null;
  }
}

/** Progress of each target of a goal, from the records in its period. */
export function goalProgress(goal: Pick<Goal, "horizon" | "period" | "targets">, data: ProgressData): TargetProgress[] {
  const range = periodRange(goal.horizon, goal.period);
  return goal.targets.map((target) => {
    const count = range ? countTarget(target, range, data) : null;
    const manual = target.kind === "custom";
    return {
      target, kind: target.kind, count, goal: target.target, manual,
      fraction: count === null ? 0 : Math.min(1, count / target.target),
      met: count !== null && count >= target.target,
      label: manual ? target.label ?? "Custom" : TARGET_KIND_LABELS[target.kind],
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
  const days = sevenDays(range).map<DayEvidence>((date) => ({ date, reviews: [], tradingTrades: [], practiceTrades: [], plans: [], passes: [], journal: [] }));
  const at = (day: string | null) => days.find((entry) => entry.date === day);
  for (const review of data.reviews) at(review.session_date)?.reviews.push(review);
  for (const plan of data.plans) if (!plan.archived) at(plan.session_date)?.plans.push(plan);
  for (const pass of data.passes) if (pass.status !== "archived") at(chicagoDate(pass.started_at))?.passes.push(pass);
  for (const entry of data.journal ?? []) if (!entry.archived) at(chicagoDate(entry.recorded_at))?.journal.push(entry);
  for (const trade of data.trades) {
    if (trade.account_id !== null && practice.has(trade.account_id)) at(tradeActualDay(trade, data.passes))?.practiceTrades.push(trade);
    else at(sessionDate(trade.entry_time))?.tradingTrades.push(trade);
  }
  return days;
}
