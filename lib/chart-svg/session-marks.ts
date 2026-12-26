// Session marks (Chris, 2026-12-25: "a vertical like subtle marking at least one candle like open or noon or close"):
// a faint vertical line at the 08:30 open, noon and the 15:00 close, Central, with the word on the time axis. The line
// stands on the left edge of the candle that opens at that moment, so everything right of it happened after.
import type { Candle } from "../trades.ts";
import { equityIndexSessionBounds, isRegularHoursSymbol, sessionDate } from "../session.ts";
import { barIndexAt, ctParts } from "./geometry.ts";

export interface SessionMark { word: "open" | "noon" | "close"; time: number; x: number; hm: string }

/** A session mark before any pixel layout: the bar that holds the moment and how far through that bar it falls. */
export interface SessionMarkTime { word: SessionMark["word"]; time: number; hm: string; barIndex: number; fraction: number }

const NOON_AFTER_OPEN_MS = 3.5 * 3_600_000;
/** Closest two marks may stand, px. A wide multi-day window keeps its opens and lets noon and close go. */
const MIN_GAP_PX = 56;

/**
 * The mark moments inside the drawn bars, in priority order (opens, then closes, then noons — the order the
 * pixel layouts keep when marks crowd). A moment no bar reaches is not marked: empty room stays empty.
 * Shared by the SVG renderer (`sessionMarks`) and the live chart (`SessionMarksPrimitive`), so a drawn
 * picture and the live chart mark the same moments the same way.
 */
export function sessionMarkCandidates(symbol: string, bars: readonly Candle[], barMs: number): SessionMarkTime[] {
  if (!isRegularHoursSymbol(symbol)) return [];
  const at = (word: SessionMarkTime["word"], time: number): SessionMarkTime[] => {
    const i = barIndexAt(bars, time);
    if (i >= 0 && time < bars[i].time + barMs) return [{ word, time, hm: ctParts(time).hm, barIndex: i, fraction: (time - bars[i].time) / barMs }];
    // The window ends exactly on the close: the 14:55 candle is the last one drawn.
    if (i === bars.length - 1 && i >= 0 && time === bars[i].time + barMs) return [{ word, time, hm: ctParts(time).hm, barIndex: i, fraction: 1 }];
    return [];
  };
  const days = [...new Set(bars.map((b) => sessionDate(b.time)))];
  const bounds = days.map((day) => equityIndexSessionBounds(day));
  return [
    ...bounds.flatMap((b) => at("open", b.rthOpen)),
    ...bounds.flatMap((b) => at("close", b.rthClose)),
    ...bounds.flatMap((b) => at("noon", b.rthOpen + NOON_AFTER_OPEN_MS)),
  ];
}

/** The mark moments inside the drawn bars, in time order. */
export function sessionMarkTimes(symbol: string, bars: readonly Candle[], barMs: number): SessionMarkTime[] {
  return sessionMarkCandidates(symbol, bars, barMs).sort((a, b) => a.time - b.time);
}

/** The marks inside the drawn bars. A moment no bar reaches is not marked: empty room on the right stays empty. */
export function sessionMarks(symbol: string, bars: readonly Candle[], xs: readonly number[], step: number, barMs: number): SessionMark[] {
  const kept: SessionMark[] = [];
  const add = (marks: SessionMark[]) => marks.forEach((m) => { if (kept.every((k) => Math.abs(k.x - m.x) >= MIN_GAP_PX)) kept.push(m); });
  for (const c of sessionMarkCandidates(symbol, bars, barMs)) {
    add([{ word: c.word, time: c.time, hm: c.hm, x: xs[c.barIndex] - step / 2 + c.fraction * step }]);
  }
  return kept.sort((a, b) => a.x - b.x);
}
