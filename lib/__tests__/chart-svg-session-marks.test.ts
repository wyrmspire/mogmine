// Session marks (Chris, 2026-12-25): a faint vertical line at the open, noon and close, named on the time axis, on every
// chart unless the document says no. Also the settled VWAP look: blue, three solid lines.
import assert from "node:assert/strict";
import test from "node:test";
import { parseChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { DARK } from "../chart-svg/theme.ts";
import type { Candle } from "../trades.ts";

const M5 = 300_000;
/** 5m candles from `from`, UTC. December Central time is UTC-6. */
const bars = (from: string, n: number): Candle[] => Array.from({ length: n }, (_, i) => ({
  time: Date.parse(from) + i * M5, open: 7000 + i / 4, high: 7002 + i / 4, low: 6999 + i / 4, close: 7001 + i / 4, volume: 100 + i,
}));
function draw(from: string, n: number, extra: { symbol?: string; layers?: Record<string, unknown>; width?: number } = {}) {
  const parsed = parseChartDocument({
    symbol: extra.symbol ?? "MES", timeframe: "5m", from, to: new Date(Date.parse(from) + n * M5).toISOString(), width: extra.width ?? 380, height: 330, layers: extra.layers ?? {},
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return renderChartSvg(parsed.value, bars(from, n));
}
const marks = (svg: string) => [...svg.matchAll(/class="session-mark" data-mark="(\w+)" x1="([\d.]+)"/g)].map((m) => ({ word: m[1], x: Number(m[2]) }));

test("a full day names the open, noon and close at their Central times", () => {
  const svg = draw("2026-12-16T14:00:00Z", 90, { width: 800 }); // 08:00 to 15:30 CT
  assert.deepEqual(marks(svg).map((m) => m.word), ["open", "noon", "close"]);
  for (const [hm, word] of [["08:30", "open"], ["12:00", "noon"], ["15:00", "close"]]) assert.match(svg, new RegExp(`>${hm}<tspan[^>]*>${word}</tspan>`));
});

test("the line stands on the left edge of the candle that opens then", () => {
  const svg = draw("2026-12-16T14:00:00Z", 24); // bar 6 opens at 08:30
  const bodies = [...svg.slice(svg.indexOf('class="candles"')).matchAll(/<rect x="([\d.]+)"[^>]*width="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const [mark] = marks(svg);
  assert.equal(mark.word, "open");
  assert.ok(mark.x > bodies[5][0] + bodies[5][1] && mark.x < bodies[6][0], `mark ${mark.x} between ${bodies[5]} and ${bodies[6]}`);
});

test("summer time moves with the clock, not with UTC", () => {
  const svg = draw("2026-07-15T13:00:00Z", 24); // 08:00 CDT
  assert.match(svg, />08:30<tspan[^>]*>open</);
});

test("a moment no candle reaches is not marked, and a window ending on the close is", () => {
  assert.deepEqual(marks(draw("2026-12-16T13:00:00Z", 12)), []); // 07:00 to 08:00
  assert.deepEqual(marks(draw("2026-12-16T19:00:00Z", 24)).map((m) => m.word), ["close"]); // 13:00 to 15:00
});

test("a chart starting just before the open keeps both the date and the word", () => {
  const svg = draw("2026-12-16T14:00:00Z", 24);
  assert.match(svg, />Dec 16 08:00</);
  assert.match(svg, />08:30<tspan[^>]*>open</);
});

test("when the date leaves no room on the axis the word goes to the top of its line", () => {
  const svg = draw("2026-12-16T14:00:00Z", 90); // phone width, narrow candles
  assert.deepEqual(marks(svg).map((m) => m.word), ["open", "noon", "close"]);
  assert.match(svg, /class="session-mark-word"[^>]*>open</);
  assert.match(svg, />Dec 16 08:00</);
});

test("a chart starting at the open keeps its date and says open", () => {
  assert.match(draw("2026-12-16T14:30:00Z", 24), />Dec 16 08:30<tspan[^>]*>open</);
});

test("opt-outs: session_marks false, standard false, and symbols without these hours", () => {
  const from = "2026-12-16T14:00:00Z";
  assert.deepEqual(marks(draw(from, 24, { layers: { session_marks: false } })), []);
  assert.deepEqual(marks(draw(from, 24, { layers: { standard: false } })), []);
  assert.deepEqual(marks(draw(from, 24, { symbol: "MGC" })), []);
});

test("session VWAP is blue and three solid lines; EMA 200 is not a second blue", () => {
  const svg = draw("2026-12-16T14:30:00Z", 40);
  const lines = [...svg.matchAll(/<path class="vwap(?:-band)?"[^>]*>/g)].map((m) => m[0]);
  assert.equal(lines.length, 3);
  for (const l of lines) { assert.match(l, new RegExp(`stroke="${DARK.vwap}"`)); assert.doesNotMatch(l, /dasharray/); }
  assert.equal(DARK.vwap, "#4D8DFF");
  assert.equal(DARK.ema[1], "#FBBF24");
});

test("a word at the top of its line goes under an off-scale level name in the same corner", () => {
  const word = (levels: unknown[]) => Number(/class="session-mark-word"[^>]*y="([\d.]+)"[^>]*>noon</.exec(draw("2026-12-16T17:50:00Z", 36, { layers: { levels } }))?.[1]); // 11:50 on
  const alone = word([]);
  const far = word([{ price: 7900, label: "ORL", role: "neutral" }]);
  assert.ok(alone > 0 && far >= alone + 12, `${alone} then ${far}`);
});
