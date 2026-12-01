// Chart from a stored trade (docs/34 P0-3): the position comes from the trade record, never from the agent, and when the
// window is omitted the chart frames itself around the trade ("automatic" control level, docs/32 §7b).
import { sanitizeStopMoves } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { CHART_LIMITS } from "./document.ts";
import type { ChartPositionInput, ChartTimeframe } from "./document.ts";
import { FRAMING_TARGETS } from "./telemetry.ts";

const TF_MS: Record<ChartTimeframe, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };
export const DEFAULT_TRADE_CHART = { width: 1000, height: 560, plotGutter: 72 } as const;

/**
 * The chart target for a stored trade. The planned target wins when stated. Otherwise the target the record
 * carries as `target_price`: the journal read returns the raw stored record (resolve.ts casts it), and trades
 * written through the agent API before `planned_target_price` was canonical carry their target under that name
 * (the reference trade-20261124-a: `target_price` 7163, planned target null — its chart showed no TARGET zone
 * until this fallback). Last, the first partial target. Primary target only: one TARGET zone per position.
 */
export function tradeTarget(trade: TradeRecord): number | null {
  if (trade.planned_target_price !== null && trade.planned_target_price !== undefined && trade.planned_target_price > 0) return trade.planned_target_price;
  const raw = (trade as { target_price?: unknown }).target_price;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  const first = (trade.partial_targets ?? []).find((t) => typeof t.price === "number" && Number.isFinite(t.price) && t.price > 0);
  return first ? first.price : null;
}

/** The stored trade as a chart position. The first stop is used when known (R basis), else the current stop.
 * The position is stamped `verified` here, server-side: it is drawn from the record, never from agent input.
 * The trade grammar rides along (docs/15 §3): stated stop moves inside the trade's life, and partial exit fills. */
export function tradeToPosition(trade: TradeRecord): ChartPositionInput {
  const position: ChartPositionInput = {
    side: trade.direction === "SHORT" ? "short" : "long",
    entry: trade.entry_price,
    entry_at: new Date(Date.parse(trade.entry_time)).toISOString(),
    truth: "verified",
  };
  const stop = trade.initial_stop_price ?? trade.stop_loss_price;
  if (stop !== null && stop !== undefined && stop > 0) position.stop = stop;
  const target = tradeTarget(trade);
  if (target !== null) position.target = target;
  if (trade.exit_price !== null && trade.exit_time) {
    position.exit = trade.exit_price;
    position.exit_at = new Date(Date.parse(trade.exit_time)).toISOString();
  }
  const entryMs = Date.parse(trade.entry_time);
  const exitMs = trade.exit_time ? Date.parse(trade.exit_time) : null;
  const inLife = (ms: number) => Number.isFinite(ms) && ms > entryMs && (exitMs === null || ms <= exitMs);
  const moves = sanitizeStopMoves(trade.stop_moves ?? []).filter((m) => inLife(Date.parse(m.time)));
  if (moves.length) position.stop_moves = moves.map((m) => ({ price: m.price, at: new Date(Date.parse(m.time)).toISOString() }));
  const partials = (trade.partial_exits ?? []).filter((x) => x.price > 0 && inLife(Date.parse(x.time)));
  if (partials.length) {
    position.partial_exits = partials.map((x) => ({
      price: x.price, at: new Date(Date.parse(x.time)).toISOString(),
      ...(typeof x.qty === "number" && x.qty >= 1 ? { qty: x.qty } : {}),
    }));
  }
  return position;
}

/**
 * A window about the trade sized for ~4 px per candle at the given width. Starts at 1m and steps to a coarser timeframe
 * only when the trade (plus margin) does not fit. The trade sits in the middle, with a little more room after it.
 */
export function frameTrade(trade: Pick<TradeRecord, "entry_time" | "exit_time">, width: number, timeframe?: ChartTimeframe): { timeframe: ChartTimeframe; from: string; to: string } {
  const entry = Date.parse(trade.entry_time);
  const exit = trade.exit_time ? Date.parse(trade.exit_time) : entry;
  const target = Math.max(20, Math.floor((width - DEFAULT_TRADE_CHART.plotGutter) / FRAMING_TARGETS.executionPxPerCandle));
  const order: ChartTimeframe[] = timeframe ? [timeframe] : ["1m", "5m", "15m"];
  let tf = order[order.length - 1];
  for (const candidate of order) {
    if ((exit - entry) / TF_MS[candidate] <= target * 0.6) { tf = candidate; break; }
  }
  const ms = TF_MS[tf];
  const durBars = Math.ceil((exit - entry) / ms);
  const total = Math.max(target, durBars + 12);
  const spare = total - durBars;
  const before = Math.floor(spare * 0.4);
  const from = Math.floor((entry - before * ms) / ms) * ms;
  let to = from + total * ms;
  if (to - from > CHART_LIMITS.maxWindowMs) to = from + CHART_LIMITS.maxWindowMs;
  return { timeframe: tf, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}
