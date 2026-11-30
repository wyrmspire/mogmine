"use client";

import type { ReactNode } from "react";
import { filterToAccountView, type AccountView } from "@/lib/account-view";
import type { TradingAccount } from "@/lib/accounts";
import { scopedReviewTrades, type SessionScopedTrade } from "@/lib/daily-review";
import type { TradeRecord } from "@/lib/trades";

export interface TodayAccountGroupsProps {
  viewedDate: string;
  accounts: readonly TradingAccount[];
  trades: readonly SessionScopedTrade[];
  view?: AccountView;
  renderTrade: (trade: TradeRecord) => ReactNode;
  empty?: ReactNode;
}

export function TodayAccountGroups({ viewedDate, accounts, trades, view = "real", renderTrade, empty = null }: TodayAccountGroupsProps) {
  const rows = filterToAccountView(scopedReviewTrades(trades, { session_date: viewedDate }, accounts), accounts, view);
  const groups = new Map<string, TradeRecord[]>();
  for (const trade of rows.reverse()) {
    if (!trade.account_id) continue;
    const group = groups.get(trade.account_id);
    if (group) group.push(trade);
    else groups.set(trade.account_id, [trade]);
  }
  if (!groups.size) return <>{empty}</>;
  const renderList = (list: readonly TradeRecord[]) => <div className="trade-list">{list.map(renderTrade)}</div>;
  if (groups.size === 1) return renderList(rows);
  const names = new Map(accounts.map(({ id, name }) => [id, name]));
  return <div>
    {[...groups].map(([id, group]) => <section key={id} aria-label={names.get(id)} style={{ marginTop: 12 }}>
      <h3 style={{ overflowWrap: "anywhere" }}>{names.get(id)}</h3>
      {renderList(group)}
    </section>)}
  </div>;
}
