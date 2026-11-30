import { accountEnvironment } from "./accounts.ts";
import type { AccountEnvironment, TradingAccount } from "./accounts.ts";

export interface AgentActivityTrade {
  id: string;
  account_id?: string | null;
  is_sample?: boolean;
  written_by?: { actor: string } | null;
}

export type AgentActivityAccount = Pick<TradingAccount, "id" | "name" | "mode" | "environment">;

export interface AgentActivityNotice {
  accountId: string | null;
  accountLabel: string;
  workspace: AccountEnvironment | null;
  tradeIds: readonly string[];
}

/** Project unseen agent-created trades in journal order. The caller owns the seen IDs. */
export function agentActivityNotices(
  trades: readonly AgentActivityTrade[],
  accounts: readonly AgentActivityAccount[],
  seenTradeIds: ReadonlySet<string>,
): AgentActivityNotice[] {
  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  const groups = new Map<string | null, string[]>();
  const included = new Set<string>();
  for (const trade of trades) {
    if (trade.written_by?.actor !== "agent" || trade.is_sample || seenTradeIds.has(trade.id) || included.has(trade.id)) continue;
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
