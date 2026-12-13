// Real journal trades for one session, reduced to what eodReview@1 may say. Pure: no I/O. The caller (lib/agent/session-trades.ts)
// reads the records through JournalCommands; nothing here is the simulated demo store.
import { pnlCents } from "../accounts.ts";
import type { TradingAccount } from "../accounts.ts";
import { filterAgentTrades } from "../agent/account-scope-params.ts";
import type { ResolvedAgentAccountScope } from "../agent/account-scope-params.ts";
import type { Prefs } from "../prefs-sanitize.ts";
import { resolveRSize, resultR } from "../r-size.ts";
import type { RSizeSource } from "../r-size.ts";
import { equityIndexSessionBounds, sessionDate } from "../session.ts";
import { deriveTrade, fromLegacy } from "../trade-document.ts";
import type { TradeRecord } from "../trades.ts";

export interface SessionTradeRow {
  id: string;
  accountId: string | null;
  symbol: string;
  side: "long" | "short";
  quantity: number;
  entryTime: string;
  exitTime: string | null;
  state: "closed" | "open";
  /** Null when open or not computable. */
  outcome: "win" | "loss" | "scratch" | null;
  /** GROSS result in R (before fees). Null when open or not computable. */
  resultR: number | null;
  rSizeSource: RSizeSource;
}

export interface SessionTradeContext {
  sessionDate: string;
  asOfMs: number;
  workspace: "trading" | "practice";
  practiceSessionId: string | null;
  sessionClosed: boolean;
  trades: readonly SessionTradeRow[];
}

export interface SessionTradeInput {
  sessionDate: string;
  asOfMs: number;
  scope: ResolvedAgentAccountScope;
  accounts: readonly TradingAccount[];
  trades: readonly TradeRecord[];
  prefs?: Partial<Pick<Prefs, "riskBudgetUsd">> | null;
}

function outcomeOf(trade: TradeRecord): SessionTradeRow["outcome"] {
  // Same derivation as lib/agent/session.ts; its outcome names how the trade ended (target, stop, ...), so the sign of the
  // P&L decides win or loss, and only a derived scratch is a scratch. The P&L fallback is the same one too, so a trade with a
  // known R is always counted as a win, loss or scratch.
  const derived = deriveTrade(fromLegacy(trade));
  if (derived.outcome === "scratch" || derived.is_scratch) return "scratch";
  const pnl = derived.pnl_cents ?? pnlCents(trade);
  if (pnl == null) return null;
  return pnl > 0 ? "win" : pnl < 0 ? "loss" : "scratch";
}

export function buildSessionTradeContext(input: SessionTradeInput): SessionTradeContext {
  const pass = input.scope.practiceSession;
  const scoped = filterAgentTrades(input.trades, input.accounts, input.scope)
    .filter((trade) => !trade.is_sample && sessionDate(trade.entry_time) === input.sessionDate);
  const rows: SessionTradeRow[] = [];
  for (const trade of scoped) {
    const entryMs = Date.parse(trade.entry_time);
    // A trade entered after the decision time does not exist yet.
    if (!Number.isFinite(entryMs) || entryMs > input.asOfMs) continue;
    const exitMs = trade.exit_time == null ? NaN : Date.parse(trade.exit_time);
    const closed = trade.status === "closed" && Number.isFinite(exitMs) && exitMs <= input.asOfMs;
    const rSize = resolveRSize(trade, input.accounts, input.prefs);
    rows.push({
      id: trade.id, accountId: trade.account_id ?? null, symbol: trade.symbol,
      side: trade.direction === "LONG" ? "long" : "short", quantity: trade.quantity,
      entryTime: trade.entry_time, exitTime: closed ? trade.exit_time : null,
      state: closed ? "closed" : "open",
      outcome: closed ? outcomeOf(trade) : null,
      resultR: closed ? resultR(trade, rSize) : null,
      rSizeSource: rSize.source,
    });
  }
  rows.sort((a, b) => Date.parse(a.entryTime) - Date.parse(b.entryTime) || (a.id < b.id ? -1 : 1));
  return {
    sessionDate: input.sessionDate, asOfMs: input.asOfMs,
    workspace: pass ? "practice" : "trading", practiceSessionId: pass?.id ?? null,
    sessionClosed: input.asOfMs >= equityIndexSessionBounds(input.sessionDate).close,
    trades: rows,
  };
}

export interface SessionTradeSummary {
  sessionState: "verified-empty" | "has-trades";
  sessionClosed: boolean;
  workspace: "trading" | "practice";
  tradesCount: number;
  closedCount: number;
  openCount: number;
  wins: number;
  losses: number;
  scratches: number;
  /** Closed trades whose gross R could not be computed. */
  unknownResultCount: number;
  /** Gross R over closed trades; null when any closed trade is unknown. Open trades are excluded. */
  totalResultR: number | null;
  tradesJson: string;
  summaryText: string;
}

export function summarizeSessionTrades(context: SessionTradeContext): SessionTradeSummary {
  const rows = context.trades;
  const closed = rows.filter((row) => row.state === "closed");
  const count = (outcome: string) => closed.filter((row) => row.outcome === outcome).length;
  const unknown = closed.filter((row) => row.resultR === null).length;
  const total = unknown > 0 ? null : Math.round(closed.reduce((sum, row) => sum + (row.resultR ?? 0), 0) * 100) / 100;
  const openCount = rows.length - closed.length;
  const sessionState = rows.length === 0 ? "verified-empty" : "has-trades";
  const lines = [
    `Session ${context.sessionDate} (${context.workspace}${context.practiceSessionId ? ", practice pass" : ""}), as of ${new Date(context.asOfMs).toISOString()}; ${context.sessionClosed ? "session closed" : "session still open"}.`,
  ];
  if (rows.length === 0) {
    lines.push("Verified empty: the journal was read successfully and holds no trades for this session at this time.");
  } else {
    lines.push(`${rows.length} trade(s): ${closed.length} closed, ${openCount} open (open trades are not in the total).`);
    lines.push(`Closed: ${count("win")} win, ${count("loss")} loss, ${count("scratch")} scratch.`);
    lines.push(total === null
      ? `Total gross R unknown: ${unknown} closed trade(s) have no computable R.`
      : `Total gross R (before fees) over closed trades: ${total}.`);
  }
  return {
    sessionState, sessionClosed: context.sessionClosed, workspace: context.workspace,
    tradesCount: rows.length, closedCount: closed.length, openCount,
    wins: count("win"), losses: count("loss"), scratches: count("scratch"),
    unknownResultCount: unknown, totalResultR: total,
    tradesJson: JSON.stringify(rows), summaryText: lines.join("\n"),
  };
}
