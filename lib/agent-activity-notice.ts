import { accountEnvironment } from "./accounts.ts";
import type { AccountEnvironment, TradingAccount } from "./accounts.ts";

export interface AgentActivityTrade {
  id: string;
  account_id?: string | null;
  is_sample?: boolean;
  /** The server's create stamp (lib/agent/provenance.ts TradeOrigin). Edited notes never set it. */
  created_by?: { actor: string; at?: string } | null;
}

export type AgentActivityAccount = Pick<TradingAccount, "id" | "name" | "mode" | "environment">;

export interface AgentActivityNotice {
  accountId: string | null;
  accountLabel: string;
  workspace: AccountEnvironment | null;
  tradeIds: readonly string[];
}

/** Project unseen agent-created trades in journal order, grouped by account. */
export function agentActivityNotices(
  trades: readonly AgentActivityTrade[],
  accounts: readonly AgentActivityAccount[],
  seenTradeIds: ReadonlySet<string>,
): AgentActivityNotice[] {
  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  const groups = new Map<string | null, string[]>();
  const included = new Set<string>();
  for (const trade of trades) {
    if (trade.created_by?.actor !== "agent" || trade.is_sample || seenTradeIds.has(trade.id) || included.has(trade.id)) continue;
    included.add(trade.id);
    const accountId = trade.account_id ?? null;
    const group = groups.get(accountId);
    if (group) group.push(trade.id);
    else groups.set(accountId, [trade.id]);
  }

  return Array.from(groups, ([accountId, tradeIds]) => {
    const account = accountId === null ? undefined : accountsById.get(accountId);
    return {
      accountId,
      accountLabel: account?.name ?? (accountId === null ? "Unassigned" : "Unavailable account"),
      workspace: account ? accountEnvironment(account) : null,
      tradeIds,
    };
  });
}

/**
 * Scope agent-activity notices to the active workspace so Practice alerts stay in Practice
 * and Trading alerts stay in Trading, while exposing a quiet cross-workspace trade count.
 */
export function scopedAgentActivityNotices(
  trades: readonly AgentActivityTrade[],
  accounts: readonly AgentActivityAccount[],
  seenTradeIds: ReadonlySet<string>,
  activeWorkspace?: AccountEnvironment | null,
): {
  notices: AgentActivityNotice[];
  otherWorkspaceCount: number;
} {
  const allNotices = agentActivityNotices(trades, accounts, seenTradeIds);
  if (!activeWorkspace) return { notices: allNotices, otherWorkspaceCount: 0 };

  const notices: AgentActivityNotice[] = [];
  let otherWorkspaceCount = 0;
  for (const notice of allNotices) {
    if (notice.workspace === activeWorkspace || notice.workspace === null) notices.push(notice);
    else otherWorkspaceCount += notice.tradeIds.length;
  }
  return { notices, otherWorkspaceCount };
}

/** Agent-created trades not yet acknowledged: created after `seenAt` (all of them when nothing was seen yet). */
export function unseenAgentTrades<T extends AgentActivityTrade>(trades: readonly T[], seenAt: string | null | undefined): T[] {
  const seenMs = seenAt ? Date.parse(seenAt) : Number.NEGATIVE_INFINITY;
  return trades.filter((trade) => {
    const at = trade.created_by?.actor === "agent" && trade.created_by.at ? Date.parse(trade.created_by.at) : Number.NaN;
    return Number.isFinite(at) && at > seenMs;
  });
}
