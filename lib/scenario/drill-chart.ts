// Turns a drill card into documents for the one chart renderer (lib/chart-svg). Pure; runs in the browser.
import type { ChartDocument } from "../chart-svg/document.ts";
import { barIndexAt } from "../chart-svg/geometry.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { RenderReport } from "../chart-svg/telemetry.ts";
import type { Candle } from "../trades.ts";
import { cardSource1m, DRILL_SYMBOL } from "./drill.ts";
import type { DrillAnswer, DrillCard, DrillResult, DrillTimeframe } from "./drill.ts";

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export interface DrillPicture { svg: string; plot: NonNullable<RenderReport["plot"]>; high: number; low: number; bars: Candle[] }

/** Candles that fit at a readable width: about 5.5 px each, the same on both timeframes. */
export const barsThatFit = (width: number) => Math.max(40, Math.min(150, Math.floor((width - 72) / 5.5)));

function levelInputs(card: DrillCard, from: number, to: number): NonNullable<ChartDocument["layers"]["levels"]> {
  return card.levels.filter((l) => l.knownAt < to).map((l) => ({
    price: l.price, label: l.key,
    role: l.key.startsWith("ADR") ? "adr" as const : l.key === "PDH" || l.key === "ONH" ? "resistance" as const : l.key === "PDC" ? "neutral" as const : "support" as const,
    // The line starts when the level was known. A level older than the window just crosses it.
    ...(l.knownAt > from ? { from: iso(l.knownAt), known_at: iso(l.knownAt) } : {}),
  }));
}

function draw(doc: ChartDocument, bars: Candle[], warmup: Candle[], extra: { futureSlots?: number; scalePrices?: number[]; requireFullSessionVwap?: boolean; source1m?: readonly Candle[] }, uid: string): DrillPicture {
  const report = emptyReport();
  const svg = renderChartSvg(doc, bars, { warmup, report, compactHeader: true, ...extra });
  // Several charts share one page, so each keeps its own clip ids.
  return { svg: svg.replaceAll("mm-plot", `mm-plot-${uid}`).replaceAll("mm-all", `mm-all-${uid}`), plot: report.plot!, high: report.scaleHigh, low: report.scaleLow, bars };
}

/** The chart before answering: ends at "now", with empty room on the right to place the trade. */
export function cardDocument(card: DrillCard, tf: DrillTimeframe, width: number, height: number) {
  const fit = barsThatFit(width);
  const futureSlots = Math.round(fit * 0.2);
  const all = tf === "5m" ? card.bars5 : card.bars15;
  const cut = Math.max(0, all.length - (fit - futureSlots));
  const bars = all.slice(cut);
  const doc: ChartDocument = {
    symbol: DRILL_SYMBOL, timeframe: tf, from: iso(bars[0].time), to: iso(card.decisionAt), width, height,
    ...(tf === "15m" && card.forming15 !== null ? { forming_bar_elapsed_minutes: card.forming15 } : {}),
    layers: { candles: true, volume: "pane", vwap: true, ema: [200], levels: levelInputs(card, bars[0].time, card.decisionAt) },
  };
  return { doc, bars, warmup: all.slice(0, cut), futureSlots, source1m: cardSource1m(card), requireFullSessionVwap: true };
}

export function cardPicture(card: DrillCard, tf: DrillTimeframe, width: number, height: number, scalePrices: number[]): DrillPicture {
  const { doc, bars, warmup, futureSlots, source1m, requireFullSessionVwap } = cardDocument(card, tf, width, height);
  return draw(doc, bars, warmup, { futureSlots, scalePrices, source1m, requireFullSessionVwap }, tf);
}

/** Visible tail, then what happened, decision marked. Shared by the drill
 *  reveal (windowed around the trade) and the imported-card aftermath
 *  (the whole sealed window, no trade overlay). */
function afterDocument(card: DrillCard, after: Candle[], width: number, height: number) {
  const start = card.decisionAt;
  const cut = Math.max(0, card.bars5.length - Math.max(20, barsThatFit(width) - after.length));
  const bars = [...card.bars5.slice(cut), ...after];
  const to = bars[bars.length - 1].time + 5 * MIN;
  const doc: ChartDocument = {
    symbol: DRILL_SYMBOL, timeframe: "5m", from: iso(bars[0].time), to: iso(to), width, height, decision_at: iso(start),
    layers: { candles: true, volume: "pane", vwap: true, ema: [200], levels: levelInputs(card, bars[0].time, to) },
  };
  return { doc, bars, warmup: card.bars5.slice(0, cut), source1m: cardSource1m(card), requireFullSessionVwap: true };
}

/** The chart after answering: some of what was visible, then what happened. The trade is drawn over it by the same overlay that placed it. */
export function revealDocument(card: DrillCard, result: DrillResult, hidden5: Candle[], width: number, height: number) {
  const start = card.decisionAt;
  // At least an hour after the decision, and half an hour past the end of the trade.
  const until = Math.max(start + 60 * MIN, (result.exitAt ?? start) + 30 * MIN);
  return afterDocument(card, hidden5.filter((b) => b.time < until), width, height);
}

/** Imported-card reveal: the whole sealed aftermath after the visible tail. */
export function aftermathPicture(card: DrillCard, aftermath5: Candle[], width: number, height: number): DrillPicture {
  const { doc, bars, warmup, source1m, requireFullSessionVwap } = afterDocument(card, aftermath5, width, height);
  return draw(doc, bars, warmup, { source1m, requireFullSessionVwap }, "aftermath");
}

export interface TradeSpan { from: number; to: number; exit: number | null }
export function revealPicture(card: DrillCard, answer: DrillAnswer, result: DrillResult, hidden5: Candle[], width: number, height: number): DrillPicture & { span: TradeSpan } {
  const { doc, bars, warmup, source1m, requireFullSessionVwap } = revealDocument(card, result, hidden5, width, height);
  const prices = "entry" in answer ? [answer.entry, answer.stop, answer.target, ...(result.exit !== null ? [result.exit] : [])] : [];
  const picture = draw(doc, bars, warmup, { scalePrices: prices, source1m, requireFullSessionVwap }, "reveal");
  const x = (ms: number) => picture.plot.firstX + barIndexAt(bars, ms) * picture.plot.step;
  const from = x(result.fillAt ?? card.decisionAt);
  return { ...picture, span: { from, to: result.exitAt === null ? picture.plot.right : Math.max(from + 2, x(result.exitAt)), exit: result.exit } };
}
