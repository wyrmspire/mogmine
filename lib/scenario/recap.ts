// The story so far on a drill card: the last cash session, the week, last week and overnight, in plain words.
// Computed only from the bars it is given, and a card gives it nothing after its own decision. Pure.
import { barIndexAt } from "../chart-svg/geometry.ts";
import { equityIndexSessionBounds, sessionDate, sessionWeekMonday } from "../session.ts";
import type { Candle } from "../trades.ts";

const MIN = 60_000;
const DAY = 1440 * MIN;
export interface RecapLine { label: string; text: string }
interface Span { open: number; high: number; low: number; close: number }

const between = (bars: readonly Candle[], from: number, to: number) =>
  bars.slice(barIndexAt(bars, from - 1) + 1, barIndexAt(bars, to - 1) + 1);
const span = (bars: readonly Candle[]): Span => ({
  open: bars[0].open, high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)), close: bars[bars.length - 1].close,
});
const n = (value: number) => String(Math.round(Math.abs(value)));
/** "a 40-point range", "an 80-point range". */
const wide = (range: number) => `${/^(8|11$|18$)/.test(n(range)) ? "an" : "a"} ${n(range)}-point range`;
const weekday = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** How far it got and where it finished. "Ran" means it kept at least 60% of its whole range. */
export function describeMove(s: Span): string {
  const range = s.high - s.low;
  const net = s.close - s.open;
  if (range <= 0) return "didn't move";
  const at = (s.close - s.low) / range;
  const where = at >= 0.8 ? "closed near the high" : at <= 0.2 ? "closed near the low" : "closed mid-range";
  const way = net > 0 ? "up" : "down";
  const kept = Math.abs(net) / range;
  const move = kept >= 0.6 ? `ran ${way} ${n(net)}` : kept >= 0.25 ? `${way} ${n(net)} in ${wide(range)}` : `chopped in ${wide(range)}`;
  return `${move}, ${where}`;
}

/** Which of two earlier prices a stretch broke, and whether it was still beyond them at the end. */
export function describeBreaks(s: Pick<Span, "high" | "low" | "close">, ref: Pick<Span, "high" | "low">, name: string): string {
  const out: string[] = [];
  if (s.high > ref.high) out.push(s.close > ref.high ? `broke ${name}'s high and held above` : `poked above ${name}'s high and came back`);
  if (s.low < ref.low) out.push(s.close < ref.low ? `broke ${name}'s low and held below` : `poked below ${name}'s low and came back`);
  return out.length ? out.join(", ") : `stayed inside ${name}'s range`;
}

/**
 * The recap at the end of `bars`, which must be in or after the cash session of their last session date. A line that
 * can't be told honestly is left out: missing hours, or a weekend jump over `maxGap` (usually a contract change, which
 * makes prices on either side not comparable).
 */
export function buildRecap(bars: readonly Candle[], maxGap: number): RecapLine[] {
  const last = bars[bars.length - 1];
  const today = sessionDate(last.time);
  const dates: string[] = [];
  for (let t = Date.parse(`${today}T00:00:00Z`) - 16 * DAY; t < Date.parse(`${today}T00:00:00Z`); t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (![0, 6].includes(new Date(t).getUTCDay())) dates.push(date);
  }
  /** True when prices at two times can be compared: no oversized jump between sessions in between. */
  const comparable = (from: number, to: number) => {
    const part = between(bars, from, to);
    return part.every((b, i) => i === 0 || b.time - part[i - 1].time < 30 * MIN || Math.abs(b.open - part[i - 1].close) <= maxGap);
  };
  const cash = dates.map((date) => {
    const b = equityIndexSessionBounds(date);
    const part = between(bars, b.rthOpen, b.rthClose);
    return part.length >= 200 ? { date, from: b.rthOpen, span: span(part) } : null;
  }).filter((d) => d !== null);

  const lines: RecapLine[] = [];
  const prev = cash.at(-1);
  const before = cash.at(-2);
  if (!prev) return lines;
  const prevName = weekday(prev.date);
  const breaks = before && comparable(before.from, prev.from + 390 * MIN) ? `. It ${describeBreaks(prev.span, before.span, weekday(before.date))}` : "";
  lines.push({ label: prevName, text: `${describeMove(prev.span)}${breaks}.` });

  const { open, rthOpen } = equityIndexSessionBounds(today);
  const night = between(bars, open, rthOpen);
  if (night.length && comparable(prev.from, rthOpen)) {
    const s = span(night);
    const net = s.close - prev.span.close;
    lines.push({ label: "Overnight", text: `${Math.abs(net) < 1 ? "flat" : `${net > 0 ? "up" : "down"} ${n(net)}`} from ${prevName}'s close. It ${describeBreaks(s, prev.span, prevName)}.` });
  }

  const monday = sessionWeekMonday(today);
  const weekOpen = equityIndexSessionBounds(monday).open;
  if (today !== monday) {
    const week = between(bars, weekOpen, last.time + MIN);
    if (week.length && week[0].time - weekOpen < 60 * MIN) {
      const s = span(week);
      const net = s.close - s.open;
      lines.push({ label: "This week", text: `${net >= 0 ? "up" : "down"} ${n(net)} so far, in ${wide(s.high - s.low)}.` });
    }
  }
  const lastOpen = equityIndexSessionBounds(new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * DAY).toISOString().slice(0, 10)).open;
  const lastWeek = between(bars, lastOpen, weekOpen);
  if (lastWeek.length && lastWeek[0].time - lastOpen < 60 * MIN) lines.push({ label: "Last week", text: `${describeMove(span(lastWeek))}.` });
  return lines;
}
