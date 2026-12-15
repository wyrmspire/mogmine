// Imported blind card, route side (docs/44/45): turn a stored blind record
// into the same DrillCard the local drill renders, so an inbox card opens
// with the identical charts. Client-safe twin of the server checks in
// persistence.ts (which pulls node:crypto and cannot ship to the browser):
// outcome keys anywhere in the blind record, a bar ending after the
// decision, or a malformed bar all fail closed (null), never a guess.
//
// The agent's proposal is stripped, not shown: side, sentence, explanation,
// chosen_option and filter_verdict stay out of the card, so Chris's answer
// is his own read of the tape, not agreement with the machine. Only
// decision-time facts travel: visible bars, the swept level's name/price,
// and the reference close.
import { aggregate, attachCardSource1m } from "./drill.ts";
import type { DrillCard, DrillLevel } from "./drill.ts";
import type { Candle } from "../trades.ts";

/** Twin of BLIND_FORBIDDEN_KEYS in persistence.ts; keep the two in step. */
const FORBIDDEN_KEYS = [
  "outcome", "reveal", "aftermath_bars", "replay_result", "net_points", "net_r", "exit_price",
] as const;

const LEVEL_KEYS = ["PDH", "PDL", "PDC", "ONH", "ONL", "ADR High", "ADR Low"] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPrice = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

function hasLeak(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasLeak);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(
    ([key, item]) => (FORBIDDEN_KEYS as readonly string[]).includes(key) || hasLeak(item),
  );
}

/**
 * Parse a stored blind record into a renderable card, or null when anything
 * is malformed or leaks. Visible bars must be 1m or 5m (aggregated up to the
 * drill's 5m/15m pair); a coarser export is refused rather than mislabelled.
 */
export function blindToDrillCard(id: string, blind: unknown): DrillCard | null {
  if (!id || !isRecord(blind) || hasLeak(blind)) return null;
  const decisionAt = blind.decision_known_at_ms;
  if (!isPrice(decisionAt) || !Array.isArray(blind.visible_bars) || !blind.visible_bars.length) return null;

  const base: Candle[] = [];
  let timeframe: number | null = null;
  for (const raw of blind.visible_bars) {
    if (!isRecord(raw)) return null;
    const { epoch_ms, timeframe_minutes, open, high, low, close, volume } = raw;
    if (!isPrice(epoch_ms) || (timeframe_minutes !== 1 && timeframe_minutes !== 5)
      || !isPrice(open) || !isPrice(high) || !isPrice(low) || !isPrice(close)
      || typeof volume !== "number" || !Number.isFinite(volume) || volume < 0) return null;
    if (high < Math.max(open, close) || low > Math.min(open, close)) return null;
    if (timeframe === null) timeframe = timeframe_minutes;
    else if (timeframe_minutes !== timeframe) return null;
    if (epoch_ms + timeframe_minutes * 60_000 > decisionAt) return null; // future leak
    if (base.length && epoch_ms <= base[base.length - 1].time) return null; // unsorted/duplicate
    base.push({ time: epoch_ms, open, high, low, close, volume });
  }
  const lastPrice = base[base.length - 1].close;
  if (blind.reference_close !== undefined && blind.reference_close !== null
    && blind.reference_close !== lastPrice) return null;

  const levels: DrillLevel[] = [];
  if (isRecord(blind.swept_level) && isPrice(blind.swept_level.price)
    && (LEVEL_KEYS as readonly string[]).includes(String(blind.swept_level.name))) {
    // The swept level predates the decision by construction (price already
    // swept it), so its line crosses the visible window.
    levels.push({
      key: blind.swept_level.name as DrillLevel["key"],
      price: blind.swept_level.price,
      knownAt: base[0].time,
    });
  }

  const bars5 = aggregate(base, 5);
  const bars15 = aggregate(base, 15);
  if (!bars5.length || !bars15.length) return null;
  const recent = bars5.slice(-12);
  const into = (decisionAt / 60_000) % 15;
  const card: DrillCard = {
    id,
    decisionAt,
    lastPrice,
    bars5,
    bars15,
    forming15: into === 0 ? null : into,
    levels,
    recap: [], // recap lines are computed from 1m session bars; imported cards don't fake them
    typicalRange: recent.reduce((sum, b) => sum + b.high - b.low, 0) / recent.length,
  };
  if (timeframe === 1) attachCardSource1m(card, base);
  return card;
}
