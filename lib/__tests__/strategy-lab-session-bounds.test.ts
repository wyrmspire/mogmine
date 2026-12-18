import test from "node:test";
import assert from "node:assert/strict";
import { equityIndexSessionBounds } from "../session.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import type { SourceBar } from "../strategy-lab/types.ts";

const MINUTE = 60_000;

// DEV-window sessions (2026-01-26..2026-08-28) chosen to cover a plain week,
// the 2026-03-08 DST spring-forward weekend, and a mid-summer week. Dates are
// regular weekdays; equityIndexSessionBounds does not model exchange holidays
// or early closes, and this pin does not claim that it does.
const DATES = [
  "2026-01-26", "2026-01-27", "2026-01-28", // plain winter week (Mon-Wed)
  "2026-03-06", "2026-03-09", "2026-03-10", // Fri before / Mon-Tue after spring-forward
  "2026-07-20", "2026-07-21", // plain summer week
  "2026-08-28", // last DEV-window session
] as const;

function buildSessions(dates: readonly string[]) {
  const bars: SourceBar[] = [];
  for (const date of dates) {
    const bounds = equityIndexSessionBounds(date);
    for (let time = bounds.open; time < bounds.close; time += MINUTE) {
      const price = 5000 + (((time - bounds.open) / MINUTE) % 13) * 0.25;
      bars.push({ time, open: price, high: price + 0.5, low: price - 0.5, close: price, volume: 100 });
    }
  }
  return buildBarSeries("MES", bars);
}

test("S2 pin: Lab session grouping agrees with equityIndexSessionBounds over DEV-window dates", () => {
  const series = buildSessions(DATES);

  // One SessionInfo per requested date, carrying the shared bounds verbatim.
  assert.deepEqual(series.sessions.map((s) => s.date), [...DATES]);
  for (const info of series.sessions) {
    const bounds = equityIndexSessionBounds(info.date);
    assert.equal(info.open, bounds.open, `${info.date} session open`);
    assert.equal(info.close, bounds.close, `${info.date} session close`);
    assert.equal(info.presentBars, info.expectedBars, `${info.date} full session built`);
  }

  // Every bar grouped under a sessionDate lies inside that session's bounds,
  // the session's first bar is exactly bounds.open, its last is the final
  // minute before bounds.close, and sessionStart points at the first bar
  // for every bar in the session.
  const firstByDate = new Map<string, number>();
  const lastByDate = new Map<string, number>();
  for (let i = 0; i < series.time.length; i += 1) {
    const date = series.sessionDate[i];
    const bounds = equityIndexSessionBounds(date);
    assert.ok(series.time[i] >= bounds.open && series.time[i] < bounds.close,
      `bar ${i} (${new Date(series.time[i]).toISOString()}) inside ${date} bounds`);
    if (!firstByDate.has(date)) firstByDate.set(date, i);
    lastByDate.set(date, i);
    assert.equal(series.sessionStart[i], firstByDate.get(date),
      `sessionStart for bar ${i} of ${date}`);
  }
  for (const date of DATES) {
    const bounds = equityIndexSessionBounds(date);
    const first = firstByDate.get(date)!;
    const last = lastByDate.get(date)!;
    assert.equal(series.time[first], bounds.open, `${date} first bar at session open`);
    assert.equal(series.time[last], bounds.close - MINUTE, `${date} last bar at final minute`);
  }
});

test("S2 pin: session starts stay on the 18:00 ET open across the DST spring-forward", () => {
  const series = buildSessions(["2026-03-06", "2026-03-09"]);
  const etHour = (time: number) => Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit",
  }).format(new Date(time)));
  for (const info of series.sessions) {
    assert.equal(etHour(info.open), 18, `${info.date} opens 18:00 ET`);
    // The UTC offset of the open shifts by one hour across the transition;
    // the two sessions must not share the same UTC clock time.
  }
  const [fri, mon] = series.sessions;
  assert.notEqual(new Date(fri.open).getUTCHours(), new Date(mon.open).getUTCHours(),
    "spring-forward moves the UTC open hour");
});
