// Pure helpers for the SVG renderer: number and XML formatting, CT time labels, scales and series maths.
import type { Candle } from "../trades.ts";

/** Fixed two-decimal number text, no exponent, no "-0". The only way numbers enter the SVG. */
export function fx(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/** XML text/attribute escape. Characters XML 1.0 cannot carry are dropped. */
export function esc(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const CT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export interface CtParts { day: string; md: string; hm: string }

/** Central Time wall clock for a UTC instant: a sortable day key, `Dec 1`, and `HH:MM`. */
export function ctParts(ms: number): CtParts {
  const p = Object.fromEntries(CT.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, md: `${p.month} ${Number(p.day)}`, hm: `${p.hour}:${p.minute}` };
}

/** A round step (1, 2, 2.5, 5 times a power of ten) giving about `target` ticks over `range`. */
export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

/** Index of the last bar opening at or before `t`; -1 when `t` is before the first bar. */
export function barIndexAt(bars: readonly Pick<Candle, "time">[], t: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/**
 * Candle body width (px) for a bar pitch (px per bar). Bodies take a fixed share of the pitch, so a sparse
 * window gets wide candles and a dense one narrow ones, the way a live chart reads; the 0.72 share leaves a
 * gap at every pitch above ~1.4 px, so neighbouring bodies never touch. Clamped at both extremes: never
 * under 1 px (sub-pixel pitches floor there and may touch — nothing narrower exists), never over 48 px, so
 * a near-empty window cannot turn one candle into a billboard.
 */
export function candleBodyWidth(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 1;
  return Math.max(1, Math.min(48, step * 0.72));
}

/** A polyline path that breaks (new `M`) at every null. */
export function linePath(xs: readonly number[], values: ReadonlyArray<number | null>, y: (p: number) => number): string {
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    d += `${pen ? "L" : "M"}${fx(xs[i])} ${fx(y(v))}`;
    pen = true;
  });
  return d;
}
