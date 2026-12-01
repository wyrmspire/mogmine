// CD-3b playbook binder (docs/23 §5.4). Pure.
// Updated to route trade filtering through lib/account-view.ts (defaulting to trading when accounts provided).
import { formatPercent, formatR } from "./format.ts";
import type { DrillRecord } from "./drills.ts";
import { DRILL_SCORE_MIN_ANSWERS } from "./drills.ts";
import { PLAYBOOK_CARD_MIN_TRADES, playbookCardData } from "./playbook-card.ts";
import type { PlaybookCardData } from "./playbook-card.ts";
import type { Playbook } from "./playbooks.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";
import type { TradingAccount } from "./accounts.ts";

export interface BinderView {
  cards: PlaybookCardData[];
  archived: number;
}

export function binderView(
  playbooks: readonly Playbook[],
  trades: readonly TradeRecord[],
  drills: readonly DrillRecord[],
  now: number,
  opts?: RSizeOptions,
  accounts?: readonly TradingAccount[],
): BinderView {
  const active = playbooks.filter((playbook) => !playbook.archived);
  return {
    cards: active.map((playbook) => playbookCardData(playbook, trades, drills, now, opts, accounts)),
    archived: playbooks.length - active.length,
  };
}

export interface StatCell {
  label: string;
  value: string;
}

export function playbookStatCells(data: PlaybookCardData, shield: boolean): StatCell[] {
  if (shield) return [];
  const { stats } = data;
  const rate = (value: number | null, format: (v: number | null) => string) => (stats.belowMinimum ? "Not enough trades yet" : format(value));
  return [
    { label: "Trades", value: String(stats.trades) },
    { label: "Win rate", value: rate(stats.winRate, formatPercent) },
    { label: "Avg R", value: rate(stats.avgR, formatR) },
  ];
}

export function playbookTileStats(data: PlaybookCardData, shield: boolean): string {
  if (shield) return "Results hidden by Shield";
  if (data.stats.belowMinimum) return `${data.stats.trades} ${data.stats.trades === 1 ? "trade" : "trades"} · not enough for rates yet`;
  return playbookStatCells(data, false).map((cell) => `${cell.label} ${cell.value}`).join(" · ");
}

export function playbookSampleLine(data: PlaybookCardData): string {
  const { stats } = data;
  const parts = [`n = ${stats.trades}`];
  if (stats.belowMinimum) parts.push(`rates from ${PLAYBOOK_CARD_MIN_TRADES}`);
  if (stats.skippedR > 0) parts.push(`${stats.skippedR} unpriceable, left out of R`);
  return parts.join(" · ");
}

export function playbookExampleCaption(data: PlaybookCardData): string {
  if (!data.example) return "No example yet";
  return data.example.basis === "clean_take" ? "Latest trade with every rule followed and a blind Take it" : "Latest trade with every rule followed";
}

export function playbookDrillLine(data: PlaybookCardData, shield: boolean): string {
  if (shield) return "Hidden by Shield";
  const { drill } = data;
  const answered = drill.take.n + drill.smaller.n + drill.pass.n + drill.noR;
  if (!drill.ready) return `${answered}/${DRILL_SCORE_MIN_ANSWERS} trades drilled. The take-versus-pass comparison appears at ${DRILL_SCORE_MIN_ANSWERS}.`;
  return `Take it: ${formatR(drill.take.avgR)} avg (n ${drill.take.n}) · Pass: ${formatR(drill.pass.avgR)} avg (n ${drill.pass.n})`;
}
