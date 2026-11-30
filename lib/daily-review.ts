// Daily review record (docs/design-2026-11-24/06 §2, rules 1–6; Q-3 and Q-4 in 92).
// Pure: no DOM, no React, no storage. One review per (session_date, account_id, practice_session_id).
// Totals are never stored: they are computed from the linked trades with buildDayCardData (rule 2).
import type { DayCardData } from "./day-card.ts";
import { buildDayCardData } from "./day-card.ts";
import { filterToAccountView } from "./account-view.ts";
import { accountEnvironment, type TradingAccount } from "./accounts.ts";
import { normalizeSessionScope, sessionScopeKey, type PlanningSession, type SessionScope } from "./plans.ts";
import { sessionDate } from "./session.ts";
import { DEFAULT_OWNER_USER_ID } from "./trades.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";

export type ReviewPointKind = "went_well" | "mistake" | "observation" | "next_time";
export type DailyReviewStatus = "draft" | "done";

export interface ReviewPoint {
  id: string;
  kind: ReviewPointKind;
  /** <= 500 characters. Commentary only (HR-1). */
  text: string;
  /** A point may be about one linked trade. */
  trade_id: string | null;
}

export interface DailyReview extends SessionScope {
  /** e.g. "review-2026-11-23" or "review-2026-11-23-<account_id>" */
  id: string;
  /** Invariant 7: DEFAULT_OWNER_USER_ID on this device. */
  user_id: string;
  /** YYYY-MM-DD, the trading day (17:00 CT rollover, `sessionDate`). */
  session_date: string;
  /** null denotes a whole-day Trading review, or an older review without an account. */
  account_id: string | null;
  /** Explicit trade links, in display order. The trader confirms them. */
  trade_ids: string[];
  /** Planning sessions of that day, if any (OD-51). */
  plan_ids: string[];
  points: ReviewPoint[];
  /** The one lesson for tomorrow. <= 500 characters. */
  lesson: string;
  /** "done" never changes any trade's review_status (Q-4). */
  status: DailyReviewStatus;
  /** Wall-clock ISO time when first written (AGENTS §6.5). Never overwritten. */
  recorded_at: string;
  updated_at?: string;
}

export const DAILY_REVIEW_LIMITS = { pointText: 500, lesson: 500 } as const;

export function dailyReviewId(sessionDateStr: string, accountId: string | null, practiceSessionId?: string | null): string {
  if (practiceSessionId != null) return `review-practice:${dailyReviewScopeKey(sessionDateStr, accountId, practiceSessionId)}`;
  return accountId ? `review-${sessionDateStr}-${accountId}` : `review-${sessionDateStr}`;
}

export function dailyReviewScopeKey(sessionDateStr: string, accountId: string | null, practiceSessionId?: string | null): string {
  return sessionScopeKey({ session_date: sessionDateStr, account_id: accountId, practice_session_id: practiceSessionId });
}

type ReviewAccount = Pick<TradingAccount, "id" | "mode" | "environment">;
type ScopeLinks = Omit<SessionScope, "session_date">;
export type SessionScopedTrade = TradeRecord & ScopeLinks;
type ReviewScopeOptions = { accounts?: readonly ReviewAccount[]; practiceSessionId?: string | null; includeSamples?: boolean };

export function isReviewScopeAvailable(scope: SessionScope, accounts: readonly ReviewAccount[]): boolean {
  const normalized = normalizeSessionScope(scope);
  if (!normalized) return false;
  if (normalized.account_id === null) return true;
  const account = accounts.find(({ id }) => id === normalized.account_id);
  return !!account && accountEnvironment(account) === (normalized.practice_session_id ? "practice" : "trading");
}

function recordsInReviewScope<T extends ScopeLinks>(records: readonly T[], scope: SessionScope, accounts: readonly ReviewAccount[]): T[] {
  if (!isReviewScopeAvailable(scope, accounts)) return [];
  const pass = scope.practice_session_id ?? null;
  // A whole-day Trading review keeps unassigned, pass-less records: they are legacy Trading entries (plans made before
  // accounts, trades with no account), matching the "real" view. Account and Practice reviews take only linked rows.
  const wholeDayTrading = scope.account_id == null && pass === null;
  const inScope = records.filter((record): record is T & { account_id: string | null } => (record.practice_session_id ?? null) === pass
    && (record.account_id != null || wholeDayTrading));
  return filterToAccountView(inScope, accounts, scope.account_id == null ? "real" : [scope.account_id]);
}

/** Trades that may contribute to a review, in chronological order. */
export function scopedReviewTrades<T extends SessionScopedTrade>(
  trades: readonly T[], scope: SessionScope, accounts: readonly ReviewAccount[], includeSamples = false,
): T[] {
  return recordsInReviewScope(trades, scope, accounts)
    .filter((trade) => (includeSamples || !trade.is_sample) && Number.isFinite(Date.parse(trade.entry_time)) && sessionDate(trade.entry_time) === scope.session_date)
    .sort((a, b) => Date.parse(a.entry_time) - Date.parse(b.entry_time) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Rule 1: the trades proposed for a new review of this (date, account) scope. */
export function proposeTradeIds(
  trades: readonly SessionScopedTrade[],
  sessionDateStr: string,
  accountId: string | null,
  opts?: ReviewScopeOptions,
): string[] {
  return scopedReviewTrades(trades, {
    session_date: sessionDateStr, account_id: accountId, practice_session_id: opts?.practiceSessionId,
  }, opts?.accounts ?? [], opts?.includeSamples).map((trade) => trade.id);
}

/** Rule 1: trades on the review's day that are not linked yet ("1 new trade for this day: add it?"). */
export function unlinkedDayTradeIds(
  review: SessionScope & Pick<DailyReview, "trade_ids">,
  trades: readonly SessionScopedTrade[],
  opts?: Omit<ReviewScopeOptions, "practiceSessionId">,
): string[] {
  const linked = new Set(review.trade_ids);
  return scopedReviewTrades(trades, review, opts?.accounts ?? [], opts?.includeSamples)
    .map((trade) => trade.id).filter((id) => !linked.has(id));
}

export function scopedReviewPlans(plans: readonly PlanningSession[], scope: SessionScope, accounts: readonly ReviewAccount[]): PlanningSession[] {
  return recordsInReviewScope(plans.filter((plan) => plan.session_date === scope.session_date && !plan.archived), scope, accounts)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
}

export function proposePlanIds(
  plans: readonly PlanningSession[], sessionDateStr: string, accountId: string | null = null, opts?: ReviewScopeOptions,
): string[] {
  return scopedReviewPlans(plans, {
    session_date: sessionDateStr, account_id: accountId, practice_session_id: opts?.practiceSessionId,
  }, opts?.accounts ?? []).map((plan) => plan.id);
}

/** Uniqueness (rule 5): the existing review for this (date, account) scope, if any. */
export function findExistingDailyReview(
  reviews: readonly DailyReview[],
  sessionDateStr: string,
  accountId: string | null,
  practiceSessionId?: string | null,
): DailyReview | undefined {
  const scope = normalizeSessionScope({ session_date: sessionDateStr, account_id: accountId, practice_session_id: practiceSessionId });
  if (!scope) return undefined;
  const key = sessionScopeKey(scope);
  return reviews.find((review) => review.account_id === accountId && sessionScopeKey(review) === key);
}

/**
 * Rule 2 and 6: totals computed from the linked trades via buildDayCardData.
 * Supply the account catalog for journal input. Without it the caller supplies
 * trades already scoped to this review. Samples never count toward totals.
 */
export function dailyReviewTotals(
  review: SessionScope & Pick<DailyReview, "trade_ids">,
  trades: readonly SessionScopedTrade[],
  shield: boolean,
  opts?: RSizeOptions,
): DayCardData {
  const pool = opts?.accounts ? scopedReviewTrades(trades, review, opts.accounts) : trades;
  const byId = new Map(pool.map((trade) => [trade.id, trade] as const));
  const realLinkedTrades: TradeRecord[] = [];
  for (const id of new Set(review.trade_ids)) {
    const trade = byId.get(id);
    if (trade && !trade.is_sample) realLinkedTrades.push(trade);
  }
  return buildDayCardData(review.session_date, realLinkedTrades, shield, opts);
}

export function makeDailyReview(input: {
  id?: string;
  user_id?: string;
  session_date: string;
  account_id?: string | null;
  practice_session_id?: string | null;
  trade_ids?: string[];
  plan_ids?: string[];
  points?: ReviewPoint[];
  lesson?: string;
  status?: DailyReviewStatus;
  recorded_at: string;
}): DailyReview {
  const accountId = input.account_id ?? null;
  const practiceSessionId = input.practice_session_id ?? null;
  if ((accountId !== null || practiceSessionId !== null) && !normalizeSessionScope(input)) {
    throw new Error(practiceSessionId === null ? "Invalid account review scope" : "Invalid Practice review scope");
  }
  return {
    id: input.id ?? dailyReviewId(input.session_date, accountId, practiceSessionId),
    user_id: input.user_id ?? DEFAULT_OWNER_USER_ID,
    session_date: input.session_date,
    account_id: accountId,
    ...(input.practice_session_id !== undefined ? { practice_session_id: practiceSessionId } : {}),
    trade_ids: [...(input.trade_ids ?? [])],
    plan_ids: [...(input.plan_ids ?? [])],
    points: [...(input.points ?? [])],
    lesson: input.lesson ?? "",
    status: input.status ?? "draft",
    recorded_at: input.recorded_at,
  };
}
