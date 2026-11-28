// Pure mechanical account boundary evaluator (RM-H1).
// Computes daily loss room, drawdown floor buffer, and evaluation profit target progress in integer cents.
// Replay and sample trades are excluded; copy is strictly neutral and mechanical (DS-04).

import { isReplayAccount, pnlCents } from "./accounts.ts";
import type { AccountIssue, DrawdownMode, TradingAccount } from "./accounts.ts";
import { formatBalance, formatCents } from "./format.ts";
import { sessionCloseUtc, sessionDate as toSessionDate } from "./session.ts";
import type { TradeRecord } from "./trades.ts";

export type AccountGuardrailStatus = "clear" | "caution" | "breached" | "unconfigured";

export interface DailyLossGuardrail {
  limit_cents: number;
  session_realized_cents: number;
  used_cents: number;
  remaining_cents: number;
  raw_remaining_cents: number;
  breached: boolean;
  caution: boolean;
  formatted_limit: string;
  formatted_remaining: string;
  formatted_session_pnl: string;
}

export interface DrawdownGuardrail {
  mode: DrawdownMode;
  max_loss_cents: number;
  floor_cents: number;
  buffer_cents: number;
  raw_buffer_cents: number;
  breached: boolean;
  caution: boolean;
  breached_at: string | null;
  formatted_max_loss: string;
  formatted_floor: string;
  formatted_buffer: string;
}

export interface ProfitTargetGuardrail {
  target_cents: number;
  target_balance_cents: number;
  progress_cents: number;
  remaining_cents: number;
  reached: boolean;
  reached_at: string | null;
  progress_ratio: number;
  formatted_target: string;
  formatted_target_delta: string;
  formatted_remaining: string;
  formatted_progress: string;
  summary_text: string;
}

export interface AccountGuardrailsResult {
  account_id: string;
  account_name: string;
  is_replay: boolean;
  session_date: string;
  status: AccountGuardrailStatus;
  starting_balance_cents: number;
  balance_cents: number;
  peak_cents: number;
  realized_cents: number;
  closed_trades: number;
  open_trades: number;
  issues: AccountIssue[];
  provisional: boolean;
  daily: DailyLossGuardrail | null;
  drawdown: DrawdownGuardrail | null;
  profit_target: ProfitTargetGuardrail | null;
}

interface ClosedItem {
  id: string;
  at: string;
  ms: number;
  cents: number;
}

function resolveSessionDate(sessionDate?: string): string {
  if (typeof sessionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
    return sessionDate;
  }
  return toSessionDate(Date.now());
}

/**
 * Evaluate mechanical account guardrails from `TradingAccount` rules and realized non-sample, non-replay trades.
 */
export function evaluateAccountGuardrails(
  account: TradingAccount,
  trades: TradeRecord[],
  sessionDate?: string,
): AccountGuardrailsResult {
  const activeSession = resolveSessionDate(sessionDate);
  const replay = isReplayAccount(account);
  const rules = account.rules;
  const drawdownMode: DrawdownMode =
    rules.drawdown === "static" || rules.drawdown === "trailing_eod" ? rules.drawdown : "trailing";

  const maxLossCents =
    typeof rules.max_loss_cents === "number" && Number.isFinite(rules.max_loss_cents) && rules.max_loss_cents > 0
      ? Math.round(rules.max_loss_cents)
      : null;
  const dailyLossCents =
    typeof rules.daily_loss_cents === "number" && Number.isFinite(rules.daily_loss_cents) && rules.daily_loss_cents > 0
      ? Math.round(rules.daily_loss_cents)
      : null;
  const profitTargetCents =
    typeof rules.profit_target_cents === "number" && Number.isFinite(rules.profit_target_cents) && rules.profit_target_cents > 0
      ? Math.round(rules.profit_target_cents)
      : null;

  const issues: AccountIssue[] = [];
  const items: ClosedItem[] = [];
  let openTrades = 0;

  if (!replay) {
    for (const trade of trades) {
      if (trade.is_sample || trade.account_id !== account.id) continue;
      if (trade.status === "open" || trade.exit_time == null) {
        openTrades += 1;
        continue;
      }
      const ms = Date.parse(trade.exit_time);
      if (!Number.isFinite(ms)) {
        issues.push({ trade_id: trade.id, reason: "undated" });
        continue;
      }
      const cents = pnlCents(trade);
      if (cents == null) {
        issues.push({ trade_id: trade.id, reason: "unpriceable" });
        continue;
      }
      items.push({ id: trade.id, at: trade.exit_time, ms, cents });
    }
  }

  items.sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const start = Math.round(account.starting_balance_cents);
  let balance = start;
  let realized = 0;
  let peak = start;
  let breachedAt: string | null = null;
  let reachedAt: string | null = null;
  const floorFor = (high: number) =>
    maxLossCents == null ? null : (drawdownMode === "static" ? start : high) - maxLossCents;
  const targetBalance = profitTargetCents == null ? null : start + profitTargetCents;
  const sessionRealized = new Map<string, number>();

  let previousSession: string | null = null;
  let lastAt: string | null = null;

  for (const item of items) {
    const itemSession = toSessionDate(item.ms);
    if (drawdownMode === "trailing_eod" && previousSession !== null && itemSession !== previousSession) {
      peak = Math.max(peak, balance);
    }
    previousSession = itemSession;
    balance += item.cents;
    realized += item.cents;
    sessionRealized.set(itemSession, (sessionRealized.get(itemSession) ?? 0) + item.cents);
    if (drawdownMode !== "trailing_eod") {
      peak = Math.max(peak, balance);
    }
    const floor = floorFor(peak);
    if (floor != null && breachedAt == null && balance <= floor) {
      breachedAt = item.at;
    }
    if (targetBalance != null && reachedAt == null && balance >= targetBalance) {
      reachedAt = item.at;
    }
    lastAt = item.at;
  }

  if (drawdownMode === "trailing_eod" && previousSession !== null && lastAt !== null) {
    const endedBeforeActive = previousSession < activeSession;
    const closedByClock = sessionDate === undefined && Date.now() > sessionCloseUtc(lastAt);
    if (endedBeforeActive || closedByClock) {
      peak = Math.max(peak, balance);
    }
  }

  const daily: DailyLossGuardrail | null =
    dailyLossCents == null
      ? null
      : (() => {
          const sessionPnl = sessionRealized.get(activeSession) ?? 0;
          const rawRemaining = dailyLossCents + sessionPnl;
          const remaining = Math.max(0, rawRemaining);
          const breached = rawRemaining <= 0;
          const caution = !breached && remaining * 4 <= dailyLossCents;
          return {
            limit_cents: dailyLossCents,
            session_realized_cents: sessionPnl,
            used_cents: Math.max(0, -sessionPnl),
            remaining_cents: remaining,
            raw_remaining_cents: rawRemaining,
            breached,
            caution,
            formatted_limit: formatBalance(dailyLossCents),
            formatted_remaining: formatBalance(remaining),
            formatted_session_pnl: formatCents(sessionPnl),
          };
        })();

  const drawdown: DrawdownGuardrail | null =
    maxLossCents == null
      ? null
      : (() => {
          const floor = (floorFor(peak) as number);
          const rawBuffer = balance - floor;
          const buffer = Math.max(0, rawBuffer);
          const breached = breachedAt !== null || rawBuffer <= 0;
          const caution = !breached && buffer * 4 <= maxLossCents;
          return {
            mode: drawdownMode,
            max_loss_cents: maxLossCents,
            floor_cents: floor,
            buffer_cents: buffer,
            raw_buffer_cents: rawBuffer,
            breached,
            caution,
            breached_at: breachedAt,
            formatted_max_loss: formatBalance(maxLossCents),
            formatted_floor: formatBalance(floor),
            formatted_buffer: formatBalance(buffer),
          };
        })();

  const profit_target: ProfitTargetGuardrail | null =
    profitTargetCents == null || targetBalance == null
      ? null
      : (() => {
          const progressCents = balance - start;
          const remainingCents = Math.max(0, targetBalance - balance);
          const reached = reachedAt !== null || balance >= targetBalance;
          const progressRatio = Math.max(0, progressCents / profitTargetCents);
          const formattedTarget = formatBalance(targetBalance);
          const formattedRemaining = formatBalance(remainingCents);
          const summaryText = reached
            ? `Evaluation target balance reached (${formattedTarget}).`
            : `${formattedRemaining} below target balance (${formattedTarget}).`;
          return {
            target_cents: profitTargetCents,
            target_balance_cents: targetBalance,
            progress_cents: progressCents,
            remaining_cents: remainingCents,
            reached,
            reached_at: reachedAt,
            progress_ratio: progressRatio,
            formatted_target: formattedTarget,
            formatted_target_delta: formatBalance(profitTargetCents),
            formatted_remaining: formattedRemaining,
            formatted_progress: formatCents(progressCents),
            summary_text: summaryText,
          };
        })();

  let status: AccountGuardrailStatus = "clear";
  if (daily == null && drawdown == null && profit_target == null) {
    status = "unconfigured";
  } else if (daily?.breached || drawdown?.breached) {
    status = "breached";
  } else if (daily?.caution || drawdown?.caution) {
    status = "caution";
  }

  return {
    account_id: account.id,
    account_name: account.name,
    is_replay: replay,
    session_date: activeSession,
    status,
    starting_balance_cents: start,
    balance_cents: balance,
    peak_cents: peak,
    realized_cents: realized,
    closed_trades: items.length,
    open_trades: openTrades,
    issues,
    provisional: openTrades > 0 || issues.length > 0,
    daily,
    drawdown,
    profit_target,
  };
}
