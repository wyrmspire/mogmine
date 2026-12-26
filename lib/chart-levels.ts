// LV-2 (docs/24 §5, docs/12 §5): turn LV-1 levels into the lines the chart paints. Pure, no I/O.
import { adrHistoryDates, computeLevelsFromInputs, extractSessionInputsFromCandles, mergeCandleWindows } from "./levels.ts";
import type { ComputedLevel, ComputedLevelType, SettlementQuote } from "./levels.ts";
import { planStateAsOf } from "./plans.ts";
import type { PlanningSession } from "./plans.ts";
import { equityIndexSessionBounds, offsetSessionDate, previousRegularSessionDate, sessionDate, sessionWeekMonday } from "./session.ts";
import { formatPrice } from "./format.ts";
import { specFor } from "./trades.ts";
import type { Candle, Timeframe } from "./trades.ts";
import { adrWithheld, SETTLEMENT_LEVEL_KEYS, settlementWithheld, withheldReasons } from "./level-withheld.ts";
import type { WithheldLevel } from "./level-withheld.ts";
export { stackLabels } from "./label-stack.ts";
export { withheldText } from "./level-withheld.ts";
export type { WithheldLevel } from "./level-withheld.ts";
export { levelPills, levelsSummary, tradeAnchors, MERGE_TICKS } from "./level-pills.ts";
export type { LevelAnchor, LevelPill } from "./level-pills.ts";

export type LevelRole = "resistance" | "support" | "adr" | "neutral";

export interface LevelLine {
  price: number;
  price_ticks: number;
  role: LevelRole;
  /** `7547.50 PDL Globex / ADR Low`: one pill for every level at this price (LV-09). */
  label: string;
  /** The label without its price: `PDL Globex / ADR Low`. */
  names: string;
  keys: string[];
  /** A member is a settlement proxy (LV-1): the ray is dashed. */
  proxy: boolean;
  /** UTC ms where the ray starts. Null runs from the left edge (prior-day levels). */
  startAt: number | null;
  /** A settlement-type level (PDC, 3 PM close, settle): drawn as a quiet 1px dotted ray (Q-7, LB-4). */
  settlement?: boolean;
}

// Planned levels named after a settlement read the same as the computed ones (Q-7).
const SETTLEMENT_LABEL = /\b(pdc|settle|settlement|3\s*pm\s*close)\b/i;
const isSettlement = (level: LineSource) => level.type === "pdc" || level.type === "rth_close"
  || (level.type === "planned" && SETTLEMENT_LABEL.test(level.label));

// Opens, the pivot and settlement are neutral (docs/12 §5). ADR bands are yellow.
const NEUTRAL = new Set<ComputedLevelType>(["pdc", "pp", "rth_open", "rth_close", "globex_open"]);
// Levels formed in the trade's own session start at the bar that formed them.
const SAME_SESSION = new Set<ComputedLevelType>(["globex_open", "onh", "onl", "adr_high", "adr_low", "adr_inner_high", "adr_inner_low", "h1_high", "h1_low", "h4_high", "h4_low"]);
/** One drawable level: computed by LV-1, or authored in a planning session (`planned`, PS-3). */
export type LineSource = Pick<ComputedLevel, "price" | "price_ticks" | "formed_at"> & {
  key: string;
  type: ComputedLevelType | "planned";
  label: string;
};

const ROLE_RANK: Record<LevelRole, number> = { adr: 3, resistance: 2, support: 2, neutral: 1 };

/** Role by type, then by side of the reference price. */
export function levelRole(level: Pick<LineSource, "type" | "price">, referencePrice: number): LevelRole {
  if (level.type.startsWith("adr_")) return "adr";
  if ((level.type !== "planned" && NEUTRAL.has(level.type)) || level.price === referencePrice) return "neutral";
  return level.price > referencePrice ? "resistance" : "support";
}

/** The paint slot a level's colour comes from, before a surface resolves it to a hex. */
export type LevelColorSlot = "resistance" | "support" | "neutral" | "settlement";

const ADR_HIGH = /\bhigh\b/i;
const ADR_LOW = /\blow\b/i;

/**
 * Which colour slot paints a level — the owner's grammar (2026-12-02): colour carries role.
 * Resistance and support stand as drawn. An ADR band is read from its name ("ADR High" paints as
 * resistance, "ADR Low" as support; a name that reads neither way, or both, is never guessed and
 * stays neutral). The settlement family (settlement, PDC, settle, 3 PM close) leaves neutral grey
 * for the settlement slot: PDC is the settlement fallback, so the prior day close reads the same.
 * One decision shared by the SVG renderer (lib/chart-svg/theme.ts) and the interactive chart
 * (lib/theme.ts), so the surfaces cannot drift; each resolves the slot through its own tokens.
 */
export function levelColorSlot(role: LevelRole, names: string): LevelColorSlot {
  if (role === "resistance") return "resistance";
  if (role === "support") return "support";
  if (role === "adr") {
    const high = ADR_HIGH.test(names);
    const low = ADR_LOW.test(names);
    if (high && !low) return "resistance";
    if (low && !high) return "support";
  }
  // Only the neutral role and an unread ADR band reach here: the rest returned above.
  if (SETTLEMENT_LABEL.test(names)) return "settlement";
  return "neutral";
}

const SETTLEMENT_NAME = /\b(settle|settlement)\b(?!\s*\(?proxy)/i;
const SETTLEMENT_STAND_IN = /\b(pdc|settlement\s*\(?proxy)\b/i;

export interface OffScaleSettlement { price: number; direction: "above" | "below"; approximate: boolean }

/**
 * Settlement when the price scale does not reach it, or null when it is on the chart or not known (Chris,
 * 2026-12-26: a small arrow on the price scale, top or bottom). A level named settlement is used first; PDC only
 * stands in when there is none, and is marked approximate because it may be a plain prior close. The 3 PM close
 * is not a settlement. With several, the one nearest the scale. Shared by the drawn picture and the live chart.
 */
export function offScaleSettlement(levels: readonly { price: number; names: string }[], low: number, high: number): OffScaleSettlement | null {
  const named = levels.filter((l) => SETTLEMENT_NAME.test(l.names));
  const pool = named.length ? named : levels.filter((l) => SETTLEMENT_STAND_IN.test(l.names));
  if (!pool.length || pool.some((l) => l.price >= low && l.price <= high)) return null;
  const gap = (price: number) => Math.max(low - price, price - high);
  const { price } = pool.reduce((best, l) => (gap(l.price) < gap(best.price) ? l : best));
  return { price, direction: price > high ? "above" : "below", approximate: named.length === 0 };
}

/** One line per exact price, highest first. Levels at the same tick share one label. */
export function levelLines(levels: readonly LineSource[], referencePrice: number, symbol: string): LevelLine[] {
  const byTick = new Map<number, LineSource[]>();
  for (const level of levels) byTick.set(level.price_ticks, [...(byTick.get(level.price_ticks) ?? []), level]);
  return [...byTick.values()].map((group) => {
    const roles = group.map((level) => levelRole(level, referencePrice));
    const role = roles.reduce((best, next) => ROLE_RANK[next] > ROLE_RANK[best] ? next : best);
    const starts = group.map((level) => level.type !== "planned" && SAME_SESSION.has(level.type) && level.formed_at ? Date.parse(level.formed_at) : null);
    const startAt = starts.some((start) => start == null || !Number.isFinite(start)) ? null : Math.min(...(starts as number[]));
    return {
      price: group[0].price,
      price_ticks: group[0].price_ticks,
      role,
      label: `${formatPrice(group[0].price, symbol)} ${group.map((level) => level.label).join(" / ")}`,
      names: group.map((level) => level.label).join(" / "),
      keys: group.map((level) => level.key),
      proxy: group.some((level) => level.label === "PDC (proxy)"),
      startAt,
      settlement: group.some(isSettlement),
    };
  }).sort((a, b) => b.price_ticks - a.price_ticks);
}

// Levels the trade's own candles can supply. Settlement, pivots and ADR need other inputs (docs/12 §3A).
const CANDLE_LEVELS: readonly ComputedLevelType[] = [
  "pdh_globex", "pdl_globex", "pdh_rth", "pdl_rth", "rth_open", "rth_close", "globex_open", "onh", "onl", "week_high", "week_low",
  "h1_high", "h1_low", "h4_high", "h4_low",
];

/** Candle levels withheld for missing bars. Docs/12 §5: missing-level warnings show at every preset. */
export function missingCandleLevels(levels: readonly Pick<ComputedLevel, "key">[]): ComputedLevelType[] {
  const present = new Set(levels.map((level) => level.key));
  return CANDLE_LEVELS.filter((key) => !present.has(key));
}

/**
 * The whole regular sessions of the current week (Monday on) that come before the prior session, in order.
 * They feed `week_high` and `week_low` (LV-1). Monday to Tuesday gives none: the prior session covers them.
 */
export function earlierWeekSessionWindows(sessionDateStr: string): Array<{ sessionDate: string; from: number; to: number }> {
  const prior = previousRegularSessionDate(sessionDateStr);
  const windows: Array<{ sessionDate: string; from: number; to: number }> = [];
  for (let day = sessionWeekMonday(sessionDateStr); day < prior; day = offsetSessionDate(day, 1)) {
    const bounds = equityIndexSessionBounds(day);
    windows.push({ sessionDate: day, from: bounds.open, to: bounds.close });
  }
  return windows;
}

/**
 * The 14 completed regular sessions before `sessionDateStr`, most recent first (docs/12 LV-04).
 * Feeds ADR history on the client trade chart.
 */
export function adrHistorySessionWindows(sessionDateStr: string): Array<{ sessionDate: string; from: number; to: number }> {
  return adrHistoryDates(sessionDateStr).map((date) => {
    const bounds = equityIndexSessionBounds(date);
    return { sessionDate: date, from: bounds.open, to: bounds.close };
  });
}

/**
 * The day-mode windows the levels need for a trade: the whole prior session, the trade's session up to
 * entry, and the earlier sessions of its week. Levels are computed as of the entry, never later (no look-ahead, B-14).
 */
export function tradeLevelWindows(entryTime: string) {
  const asOf = Date.parse(entryTime);
  const date = sessionDate(asOf);
  const prior = equityIndexSessionBounds(previousRegularSessionDate(date));
  const today = equityIndexSessionBounds(date);
  return {
    sessionDate: date,
    asOf,
    prior: { from: prior.open, to: prior.close },
    today: asOf > today.open ? { from: today.open, to: Math.min(asOf, today.close) } : null,
    earlierWeek: earlierWeekSessionWindows(date),
  };
}

export interface LevelCandles {
  candles: Candle[];
  baseTimeframe: Timeframe;
}

/** LV-1 levels for a trade from day-mode candles of its own series (LV-06). Null when nothing can be computed. */
export function tradeLevels(
  trade: { symbol: string; entry_time: string },
  prior: LevelCandles,
  today: LevelCandles | null,
  earlierWeek?: readonly (LevelCandles | null)[],
  adrHistory?: readonly (LevelCandles | null)[],
  settlement?: SettlementQuote | null,
): ComputedLevel[] | null {
  const report = tradeLevelReport(trade, prior, today, earlierWeek, adrHistory, settlement);
  return report?.levels.length ? report.levels : null;
}

/** The levels and, for each candle or ADR level withheld, why (OD-55, LV-04). Null for another instrument or mixed timeframes. */
export function tradeLevelReport(
  trade: { symbol: string; entry_time: string },
  prior: LevelCandles,
  today: LevelCandles | null,
  earlierWeek?: readonly (LevelCandles | null)[],
  adrHistory?: readonly (LevelCandles | null)[],
  settlement?: SettlementQuote | null,
): { levels: ComputedLevel[]; withheld: WithheldLevel[] } | null {
  const symbol = trade.symbol.toUpperCase();
  if (symbol !== "MES" && symbol !== "MNQ") return null;
  // Both windows must be one native series and timeframe. Mixing 1m and 5m would mis-read coverage.
  if (today && today.baseTimeframe !== prior.baseTimeframe) return null;
  // Earlier week and ADR history days on another timeframe are dropped: they stay missing/withheld, and the prior-day and overnight levels still compute.
  const matchingEarlier = (earlierWeek ?? []).filter((day): day is LevelCandles => day !== null && day.baseTimeframe === prior.baseTimeframe);
  const matchingHistory = (adrHistory ?? []).filter((day): day is LevelCandles => day !== null && day.baseTimeframe === prior.baseTimeframe);
  const windows = tradeLevelWindows(trade.entry_time);
  // History windows overlap the prior session and earlier week days, so one bar can arrive twice —
  // and the session index reads a duplicated timestamp as corrupt. Merge precedence: mergeCandleWindows (lib/levels.ts).
  const merged = mergeCandleWindows([
    matchingEarlier.flatMap((day) => day.candles),
    prior.candles,
    today?.candles ?? [],
    matchingHistory.flatMap((day) => day.candles),
  ]);
  const inputs = extractSessionInputsFromCandles({
    symbol,
    provider: "yahoo_finance",
    providerSymbol: specFor(symbol)?.yahooTicker ?? "",
    sessionDate: windows.sessionDate,
    candles: merged,
    timeframe: prior.baseTimeframe,
    asOf: windows.asOf,
    ...(settlement ? { settlement } : {}),
  });
  const levels = computeLevelsFromInputs({ symbol, sessionDate: windows.sessionDate, inputs: inputs.inputs });
  const withheld = [
    ...withheldReasons(missingCandleLevels(levels), inputs.coverage, prior.baseTimeframe),
    ...(levels.some((level) => level.key.startsWith("adr_")) ? [] : adrWithheld(inputs.coverage.adr)),
    // Settlement levels are named when they cannot compute, the same as on the agent path:
    // no quote at all is `no-settlement`; a quote with a gappy prior window withholds by window.
    ...settlementWithheld(SETTLEMENT_LEVEL_KEYS.filter((key) => !levels.some((level) => level.key === key)), inputs.coverage, settlement != null),
  ];
  return { levels, withheld };
}

/** A planning session's levels as they stood at `asOf` (PS-3, B-14). Empty when the plan did not exist yet. */
export function planLevelsAsOf(plan: PlanningSession, asOf: number) {
  return planStateAsOf(plan, asOf)?.levels ?? [];
}

/** Planned levels for a trade: same instrument (OD-15), same session date, as of the entry. */
export function plannedLineSources(
  plans: readonly PlanningSession[], trade: { symbol: string; entry_time: string },
): LineSource[] {
  const asOf = Date.parse(trade.entry_time);
  if (!Number.isFinite(asOf)) return [];
  const symbol = trade.symbol.toUpperCase();
  const date = sessionDate(asOf);
  return plans
    .filter((plan) => !plan.archived && plan.session_date === date && plan.symbol === symbol)
    .flatMap((plan) => planLevelsAsOf(plan, asOf).map((level) => ({
      key: `plan:${plan.id}:${level.id}`,
      type: "planned" as const,
      price: level.price,
      price_ticks: level.price_ticks,
      label: level.label,
    })));
}
