// The open-trade card's words (Nerdout 21). Pure: turns entryReceipt() plus the levels already
// drawn on the trade chart into three separate boxes, and never merges them:
//   1. what was written before entry
//   2. what is written on the trade, time unknown
//   3. what the chart showed at entry: the machine's read, never the trader's reason
// When boxes 1 and 2 hold no reason the card says "Reason unrecorded." Box 3 never fills that gap.
import type { LevelLine } from "./chart-levels.ts";
import { entryReceipt } from "./entry-receipt.ts";
import { formatPointDistance, formatPrice } from "./format.ts";
import { INTENTION_KEYS, INTENTION_LABELS } from "./plans.ts";
import type { PlanningSession } from "./plans.ts";
import { NO_SETUP_ID } from "./playbooks.ts";
import type { PlaybookVersion } from "./playbooks.ts";
import { sessionDate } from "./session.ts";
import type { TradeRecord } from "./trades.ts";

export interface CardLine { label: string; text: string }

export interface OpenTradeCardView {
  /** Names of the plans that had something written at entry, or null when none did. */
  planName: string | null;
  before: CardLine[];
  beforeEmpty: string;
  timeUnknown: CardLine[];
  machine: CardLine[];
  reasonUnrecorded: boolean;
  /** The plan's own invalidation as of entry. Null when none was written. */
  invalidation: string | null;
}

/** How many nearby levels box 3 lists. */
export const MACHINE_LEVELS = 3;

const words = (text: string | null | undefined) => (text ?? "").trim();

/**
 * Every plan that can speak for a live trade, newest first: same session, same instrument (or none
 * named), already created at entry. Shared prep and an account's own plan can both exist, so all of them
 * are read. Practice plans and another account's plans never speak for this trade.
 */
export function plansAtEntry(plans: readonly PlanningSession[], trade: Pick<TradeRecord, "symbol" | "entry_time" | "account_id">): PlanningSession[] {
  const asOf = Date.parse(trade.entry_time);
  if (!Number.isFinite(asOf)) return [];
  const date = sessionDate(asOf);
  const symbol = trade.symbol.toUpperCase();
  return plans
    .filter((plan) => !plan.archived && !plan.practice_session_id && (!plan.account_id || plan.account_id === trade.account_id) && plan.session_date === date
      && (!plan.symbol || plan.symbol.toUpperCase() === symbol) && Date.parse(plan.created_at) <= asOf)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** The nearest computed levels at entry. Levels from the trader's own plan are left out: this box is the machine's. */
function machineLines(lines: readonly LevelLine[], trade: Pick<TradeRecord, "entry_price" | "symbol">): CardLine[] {
  return lines
    .flatMap((line) => {
      if (!line.keys.some((key) => key.startsWith("plan:"))) return [{ price: line.price, names: line.names }];
      // A planned level sits at the same price. levelLines() keeps keys and names in the same order. When a
      // name itself holds " / " they cannot be told apart, so the line is left out rather than guessed.
      const names = line.names.split(" / ");
      if (names.length !== line.keys.length) return [];
      const computed = names.filter((_, i) => !line.keys[i].startsWith("plan:"));
      return computed.length ? [{ price: line.price, names: computed.join(" / ") }] : [];
    })
    .sort((a, b) => Math.abs(a.price - trade.entry_price) - Math.abs(b.price - trade.entry_price))
    .slice(0, MACHINE_LEVELS)
    .map(({ price, names }) => {
      const gap = price - trade.entry_price;
      const where = gap === 0 ? "at your entry" : `${formatPointDistance(gap, trade.symbol)} ${gap > 0 ? "above" : "below"} entry`;
      return { label: names, text: `${formatPrice(price, trade.symbol)} · ${where}` };
    });
}

/** Null for a closed or practice trade: the card is only for a live trade that is still open. */
export function openTradeCard(
  trade: TradeRecord,
  plans: readonly PlanningSession[],
  versions: readonly PlaybookVersion[],
  playbookName: string | null,
  levels: readonly LevelLine[],
): OpenTradeCardView | null {
  if (trade.exit_time != null) return null;
  // The trade's own words are the same in every receipt; only box 1 differs by plan.
  const receipt = entryReceipt(trade, null, versions);
  if (receipt.kind !== "receipt") return null;
  const read = plansAtEntry(plans, trade).flatMap((plan) => {
    const one = entryReceipt(trade, plan, versions);
    return one.kind === "receipt" && one.before_entry ? [{ name: plan.name, state: one.before_entry, invalidation: words(one.invalidation) }] : [];
  });

  const tagged = receipt.time_unknown.playbook_id && receipt.time_unknown.playbook_id !== NO_SETUP_ID ? receipt.time_unknown.playbook_id : null;
  const before: CardLine[] = [];
  const spoke = new Set<string>();
  // "What matters now" is the newest invalidation. An older plan's different one is still listed below.
  const invalidation = read.find((plan) => plan.invalidation)?.invalidation ?? null;
  for (const { name, state, invalidation: own } of read) {
    const lines: CardLine[] = [];
    for (const key of INTENTION_KEYS) {
      const text = key === "invalidation" ? (own === invalidation ? "" : own) : words(state.intentions?.[key]);
      if (text) lines.push({ label: INTENTION_LABELS[key], text });
    }
    if (words(state.observations)) lines.push({ label: "Notes", text: words(state.observations) });
    if (tagged && state.watched) lines.push({ label: "Watch list", text: `${playbookName ?? "This playbook"} was on it` });
    if (lines.length || own) spoke.add(name);
    for (const line of lines) if (!before.some((seen) => seen.label === line.label && seen.text === line.text)) before.push(line);
  }

  const timeUnknown: CardLine[] = [];
  if (tagged) {
    timeUnknown.push({ label: "Playbook", text: `${playbookName ?? tagged}${receipt.tag_timing === "after_entry" ? " · tagged after entry" : ""}` });
  }
  if (words(receipt.time_unknown.thesis)) timeUnknown.push({ label: "Thesis", text: words(receipt.time_unknown.thesis) });
  const rules = receipt.time_unknown.rules;
  // An untouched checklist comes with the playbook. Nobody wrote it.
  if (rules && rules.followed > 0) timeUnknown.push({ label: "Checklist", text: `${rules.followed} of ${rules.total} ticked` });

  // Decided before the stop is added: a stop is a price, not a reason.
  const reasonUnrecorded = !before.length && !timeUnknown.length && !invalidation;
  if (receipt.time_unknown.initial_stop_price != null) {
    timeUnknown.push({ label: "First stop", text: formatPrice(receipt.time_unknown.initial_stop_price, trade.symbol) });
  }

  return {
    planName: spoke.size ? [...spoke].join(", ") : null,
    before,
    beforeEmpty: !read.length ? "No plan was saved before this entry." : invalidation ? "Only the invalidation above was written." : "A plan was open, but it had no reason written in it.",
    timeUnknown,
    machine: machineLines(levels, trade),
    reasonUnrecorded,
    invalidation,
  };
}
