// CD-3a playbook card data (docs/23 §5, OD-46). Pure.
// Fixed to prevent silent Practice mixing: routes trade environment scoping through lib/account-view.ts.
import { takeVsPass } from "./drills.ts";
import type { DrillRecord, TakeVsPass } from "./drills.ts";
import type { Playbook } from "./playbooks.ts";
import { runningStats } from "./selectors.ts";
import { adherence, isOpen } from "./trades.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";
import type { TradingAccount } from "./accounts.ts";
import { filterToAccountView } from "./account-view.ts";

type AccountScopeLike = Pick<TradingAccount, "id"> & { mode?: string; environment?: string };

export const PLAYBOOK_CARD_MIN_TRADES = 10;

export interface PlaybookCardData {
  playbook_id: string;
  name: string;
  rules: string[];
  example: { trade_id: string; basis: "pinned" | "clean_take" | "clean" } | null;
  stats: {
    trades: number;
    winRate: number | null;
    avgR: number | null;
    withR: number;
    skippedR: number;
    belowMinimum: boolean;
  };
  drill: TakeVsPass;
}

const isClean = (trade: TradeRecord) => {
  const score = adherence(trade);
  return score != null && score.followed === score.total;
};

export function playbookExample(playbookId: string, trades: readonly TradeRecord[], pinnedTradeId?: string | null, accounts?: readonly AccountScopeLike[]): PlaybookCardData["example"] {
  // Ensure we only consider real/trading trades or follow account environment rules (avoid silent practice mixing)
  const scopedTrades = accounts ? filterToAccountView(trades, accounts as readonly TradingAccount[], "real") : trades;
  const usable = (trade: TradeRecord) => trade.playbook_id === playbookId && !trade.is_sample && !isOpen(trade);
  const pinned = pinnedTradeId ? scopedTrades.find((trade) => trade.id === pinnedTradeId && usable(trade)) : undefined;
  if (pinned) return { trade_id: pinned.id, basis: "pinned" };
  const candidates = scopedTrades
    .filter((trade) => usable(trade) && isClean(trade))
    .sort((a, b) => Date.parse(b.entry_time) - Date.parse(a.entry_time));
  const take = candidates.find((trade) => trade.take_again === "yes");
  if (take) return { trade_id: take.id, basis: "clean_take" };
  return candidates[0] ? { trade_id: candidates[0].id, basis: "clean" } : null;
}

export function playbookCardData(
  playbook: Pick<Playbook, "id" | "name" | "checklist_rules" | "pinned_example_trade_id">,
  trades: readonly TradeRecord[],
  drills: readonly DrillRecord[],
  now: number,
  opts?: RSizeOptions,
  accounts?: readonly AccountScopeLike[],
): PlaybookCardData {
  const effectiveAccounts = accounts ?? (opts?.accounts as readonly AccountScopeLike[] | undefined);
  const scopedTrades = effectiveAccounts ? filterToAccountView(trades, effectiveAccounts as readonly TradingAccount[], "real") : trades;
  const summary = runningStats(scopedTrades, now, opts).byPlaybook.find((group) => group.playbookId === playbook.id);
  const count = summary?.tradeCount ?? 0;
  const belowMinimum = count < PLAYBOOK_CARD_MIN_TRADES;
  const drillTrades = scopedTrades.filter((trade) => trade.playbook_id === playbook.id && !trade.is_sample);
  return {
    playbook_id: playbook.id,
    name: playbook.name,
    rules: playbook.checklist_rules.map((rule) => rule.label),
    example: playbookExample(playbook.id, trades, playbook.pinned_example_trade_id, effectiveAccounts),
    stats: {
      trades: count,
      winRate: belowMinimum ? null : summary?.winRate ?? null,
      avgR: belowMinimum ? null : summary?.avgR ?? null,
      withR: summary?.withR ?? 0,
      skippedR: summary?.skippedRCount ?? 0,
      belowMinimum,
    },
    drill: takeVsPass(drills, drillTrades, opts),
  };
}
