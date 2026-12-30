// A manage card's candles, read out of its own picture. MogMech's deck builder writes them as one text chunk in the PNG,
// so the day travels with the card and no market archive or new table is read. Prices are moved by a round number and no
// date is shown, so he cannot place the day.
import { renderChartSvg } from "./chart-svg/render.ts";
import { emptyReport } from "./chart-svg/telemetry.ts";
import type { ChartLevelInput, ChartPositionInput } from "./chart-svg/document.ts";
import { fiveMinute } from "./manage-trade.ts";
import type { Tape } from "./manage-trade.ts";
import type { CallScale } from "./swipe-call.ts";
import type { Candle } from "./trades.ts";

export const BARS_CHUNK = "mogmine-bars";
const MINUTE = 60_000, CANDLE = 5 * MINUTE;

export interface ManageCard extends Tape {
  /** The close of the last candle he sees before he decides. */
  at: number;
  /** Five-minute candles up to `at`, the oldest only for warming up the indicators. */
  candles: Candle[];
  levels: ChartLevelInput[];
}

/** The text stored under `keyword` in a PNG, or null. */
export function pngText(bytes: Uint8Array, keyword: string): string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47) return null;
  const latin = new TextDecoder("latin1");
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at);
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (body.length !== size) return null;
    if (latin.decode(bytes.subarray(at + 4, at + 8)) === "tEXt") {
      const cut = body.indexOf(0);
      if (cut > 0 && latin.decode(body.subarray(0, cut)) === keyword) return latin.decode(body.subarray(cut + 1));
    }
    at += size + 12;
  }
  return null;
}

const sound = (b: Candle) => [b.time, b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite)
  && b.low > 0 && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && b.volume >= 0;
/** Rows are [minutes from `at`, open, high, low, close, volume]. */
function rows(raw: unknown, at: number): Candle[] | null {
  if (!Array.isArray(raw)) return null;
  const bars = raw.map((r) => (Array.isArray(r) ? { time: at + r[0] * MINUTE, open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] } : null));
  return bars.every((b): b is Candle => b !== null && sound(b)) ? bars : null;
}

/** The card's candles, or null when anything about them is off: a trade is never run on a day with a hole in it. */
export function readManageCard(text: string | null): ManageCard | null {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text ?? "null"); } catch { return null; }
  if (!raw || raw.v !== 1 || !Number.isSafeInteger(raw.at)) return null;
  const at = raw.at as number, candles = rows(raw.candles, at), minutes = rows(raw.minutes, at);
  if (!candles || !minutes || candles.length < 60 || minutes.length < 30 || minutes.length % 5 !== 0) return null;
  if (candles[candles.length - 1].time !== at - CANDLE || candles.some((b, i) => i > 0 && b.time <= candles[i - 1].time)) return null;
  if (minutes.some((b, i) => b.time !== at + i * MINUTE)) return null;
  const levels = Array.isArray(raw.levels) ? raw.levels as ChartLevelInput[] : null;
  if (!levels || !levels.every((l) => l && Number.isFinite(l.price) && typeof l.label === "string" && ["neutral", "adr"].includes(l.role))) return null;
  return { at, candles, minutes, levels, last: candles[candles.length - 1].close };
}

export async function loadManageCard(src: string): Promise<ManageCard | null> {
  const got = await fetch(src, { signal: AbortSignal.timeout(20_000) });
  return got.ok ? readManageCard(pngText(new Uint8Array(await got.arrayBuffer()), BARS_CHUNK)) : null;
}

export interface ManagePicture { svg: string; scale: CallScale }
const LAYERS = { candles: true, vwap: true, vwap_bands: true, weekly_vwap: true, ema: [20, 200], volume: "overlay", qqe: true } as const;
const iso = (ms: number) => new Date(ms).toISOString();

/** The lines on the picture and Settlement, plus the nearest level on a side that has none. MogMech's call_deck does the same. */
function near(levels: readonly ChartLevelInput[], low: number, high: number, last: number): ChartLevelInput[] {
  const keep = levels.filter((l) => l.label === "Settlement" || (l.price >= low && l.price <= high));
  const named = levels.filter((l) => l.role === "neutral" && l.label !== "Settlement");
  for (const side of [named.filter((l) => l.price > last), named.filter((l) => l.price < last)]) {
    if (side.length && !side.some((l) => keep.includes(l))) keep.push(side.reduce((a, b) => (Math.abs(b.price - last) < Math.abs(a.price - last) ? b : a)));
  }
  return keep;
}

/** The chart after `shown` minutes of the day. `prices` always fit on the scale; `position` draws the finished trade. */
export function managePicture(card: ManageCard, shown: number, size: { width: number; height: number; bars: number }, prices: readonly number[], position?: ChartPositionInput): ManagePicture {
  const all = [...card.candles, ...fiveMinute(card.minutes.slice(0, shown))];
  const cut = Math.max(0, all.length - size.bars), bars = all.slice(cut);
  const high = Math.max(...bars.map((b) => b.high)), low = Math.min(...bars.map((b) => b.low));
  // Room above and below to tap a stop or a target, as on the other trade cards.
  const room = Math.max(6, (high - low) * 0.3);
  const report = emptyReport();
  const svg = renderChartSvg({
    symbol: "MES", timeframe: "5m", width: size.width, height: size.height, theme: "dark", from: iso(bars[0].time), to: iso(bars[bars.length - 1].time + CANDLE),
    ...(shown > 0 && bars[0].time <= card.at ? { decision_at: iso(card.at) } : {}),
    layers: { ...LAYERS, ema: [...LAYERS.ema], levels: near(card.levels, low - room, high + room, bars[bars.length - 1].close), ...(position ? { positions: [position] } : {}) },
  }, bars, { warmup: all.slice(0, cut), compactHeader: true, futureSlots: 4, report, scalePrices: [high + room, low - room, ...prices], levelStretch: 0, volumeScale: "sqrt", pillRoles: ["support", "resistance"] });
  const plot = report.plot!;
  return {
    svg: svg.replace(/>[A-Z][a-z]{2} \d{1,2} (\d{2}:\d{2})</g, ">$1<"),
    scale: { top: plot.top / size.height, bottom: plot.bottom / size.height, high: report.scaleHigh, low: report.scaleLow, last: bars[bars.length - 1].close },
  };
}
