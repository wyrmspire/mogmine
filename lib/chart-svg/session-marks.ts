// Session marks (Chris, 2026-12-25: "a vertical like subtle marking at least one candle like open or noon or close"):
// a faint vertical line at the 08:30 open, noon and the 15:00 close, Central, with the word on the time axis. The line
// stands on the left edge of the candle that opens at that moment, so everything right of it happened after.
import type { Candle } from "../trades.ts";
import { equityIndexSessionBounds, isRegularHoursSymbol, sessionDate } from "../session.ts";
import { barIndexAt, ctParts } from "./geometry.ts";

export interface SessionMark { word: "open" | "noon" | "close"; time: number; x: number; hm: string }

const NOON_AFTER_OPEN_MS = 3.5 * 3_600_000;
/** Closest two marks may stand, px. A wide multi-day window keeps its opens and lets noon and close go. */
const MIN_GAP_PX = 56;

/** The marks inside the drawn bars. A moment no bar reaches is not marked: empty room on the right stays empty. */
export function sessionMarks(symbol: string, bars: readonly Candle[], xs: readonly number[], step: number, barMs: number): SessionMark[] {
  if (!isRegularHoursSymbol(symbol)) return [];
  const at = (word: SessionMark["word"], time: number): SessionMark[] => {
    const i = barIndexAt(bars, time);
    if (i >= 0 && time < bars[i].time + barMs) return [{ word, time, x: xs[i] - step / 2 + ((time - bars[i].time) / barMs) * step, hm: ctParts(time).hm }];
    // The window ends exactly on the close: the 14:55 candle is the last one drawn.
    if (i === bars.length - 1 && i >= 0 && time === bars[i].time + barMs) return [{ word, time, x: xs[i] + step / 2, hm: ctParts(time).hm }];
    return [];
  };
  const days = [...new Set(bars.map((b) => sessionDate(b.time)))];
  const kept: SessionMark[] = [];
  const add = (marks: SessionMark[]) => marks.forEach((m) => { if (kept.every((k) => Math.abs(k.x - m.x) >= MIN_GAP_PX)) kept.push(m); });
  const bounds = days.map((day) => equityIndexSessionBounds(day));
  for (const b of bounds) add(at("open", b.rthOpen));
  for (const b of bounds) add(at("close", b.rthClose));
  for (const b of bounds) add(at("noon", b.rthOpen + NOON_AFTER_OPEN_MS));
  return kept.sort((a, b) => a.x - b.x);
}
