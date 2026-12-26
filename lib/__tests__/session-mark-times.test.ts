// Session mark moments for the live chart (board row `session-marks-everywhere`): the live chart's
// SessionMarksPrimitive and the SVG renderer share `sessionMarkTimes`, so both mark the same moments.
import assert from "node:assert/strict";
import test from "node:test";
import { sessionMarkTimes } from "../chart-svg/session-marks.ts";
import type { Candle } from "../trades.ts";

const M5 = 300_000;
/** 5m candles from `from`, UTC. December Central time is UTC-6. */
const bars = (from: string, n: number): Candle[] => Array.from({ length: n }, (_, i) => ({
  time: Date.parse(from) + i * M5, open: 7000 + i / 4, high: 7002 + i / 4, low: 6999 + i / 4, close: 7001 + i / 4, volume: 100 + i,
}));

test("a full day gives the open, noon and close at their Central times", () => {
  const marks = sessionMarkTimes("MES", bars("2026-12-16T14:00:00Z", 90), M5); // 08:00 to 15:30 CT
  assert.deepEqual(marks.map((m) => [m.word, m.hm]), [["open", "08:30"], ["noon", "12:00"], ["close", "15:00"]]);
  assert.deepEqual(marks.map((m) => new Date(m.time).toISOString()), [
    "2026-12-16T14:30:00.000Z", "2026-12-16T18:00:00.000Z", "2026-12-16T21:00:00.000Z",
  ]);
});

test("the open stands on the bar that opens at 08:30, at its left edge", () => {
  const [open] = sessionMarkTimes("MES", bars("2026-12-16T14:00:00Z", 24), M5); // bar 6 opens at 08:30
  assert.equal(open.word, "open");
  assert.equal(open.barIndex, 6);
  assert.equal(open.fraction, 0);
});

test("summer time moves with the clock, not with UTC", () => {
  const marks = sessionMarkTimes("MES", bars("2026-07-15T13:00:00Z", 24), M5); // 08:00 CDT
  assert.deepEqual(marks.map((m) => m.word), ["open"]);
  assert.equal(new Date(marks[0].time).toISOString(), "2026-07-15T13:30:00.000Z");
});

test("a moment no candle reaches is not marked, and a window ending on the close is", () => {
  assert.deepEqual(sessionMarkTimes("MES", bars("2026-12-16T13:00:00Z", 12), M5), []); // 07:00 to 08:00
  const closing = sessionMarkTimes("MES", bars("2026-12-16T19:00:00Z", 24), M5); // 13:00 to 15:00
  assert.deepEqual(closing.map((m) => m.word), ["close"]);
  assert.equal(closing[0].fraction, 1); // the close falls at the right edge of the last bar
});

test("symbols without these hours get no marks", () => {
  assert.deepEqual(sessionMarkTimes("MGC", bars("2026-12-16T14:00:00Z", 90), M5), []);
});
