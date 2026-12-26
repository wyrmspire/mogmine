import assert from "node:assert/strict";
import { test } from "node:test";
import { renderChartSvg } from "../chart-svg/render.ts";
import type { ChartDocument } from "../chart-svg/document.ts";

const BAR = 5 * 60_000;
const start = Date.parse("2026-03-04T14:30:00Z");
const bars = Array.from({ length: 36 }, (_, i) => ({ time: start + i * BAR, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: i === 0 ? 40_000 : 400 }));
const doc = (layers: ChartDocument["layers"]): ChartDocument => ({
  symbol: "MES", timeframe: "5m", width: 380, height: 520, theme: "dark",
  from: new Date(start).toISOString(), to: new Date(start + 36 * BAR).toISOString(), layers,
});
const textY = (svg: string, word: string) => Number(new RegExp(`y="(\\d+)"[^>]*>${word}<`).exec(svg)?.[1]);

test("no legend: a full indicator set draws no colour key and the header stays one row", () => {
  // Settled indicator standard (Chris, 2026-12-25): "i dont need a legend. The lines are the legend."
  const svg = renderChartSvg(doc({ candles: true, vwap: true, ema: [20, 200], qqe: true }), bars, { compactHeader: true });
  assert.equal(textY(svg, "MES · 5m"), 17);
  assert.doesNotMatch(svg, />VWAP</);
  assert.doesNotMatch(svg, />EMA 20</);
  assert.doesNotMatch(svg, />EMA 200</);
  // The subtitle is the only 10.5px header text left; every legend entry used that size.
  assert.equal((svg.match(/font-size="10\.5"/g) ?? []).length, 1);
  const titled = renderChartSvg({ ...doc({ candles: true, vwap: true, ema: [20, 200], qqe: true }), title: "Card" }, bars, { compactHeader: true });
  assert.equal((titled.match(/font-size="10\.5"/g) ?? []).length, 1);
});

test("square-root volume keeps quiet bars readable and says so", () => {
  const heights = (svg: string) => [...svg.match(/<g class="volume"[^>]*>(.*?)<\/g>/)![1].matchAll(/height="([\d.]+)"/g)].map((m) => Number(m[1]));
  const layers: ChartDocument["layers"] = { candles: true, volume: "pane" };
  const linear = heights(renderChartSvg(doc(layers), bars, { volumeScale: "linear" }));
  const svg = renderChartSvg(doc(layers), bars, { volumeScale: "sqrt" });
  assert.ok(heights(svg)[1] > 5 * linear[1], `${heights(svg)[1]} against ${linear[1]}`);
  assert.match(svg, />40\.0K √<|>40K √</);
});

test("an unknown volume value is refused, not drawn as slivers", () => {
  assert.throws(() => renderChartSvg(doc({ candles: true, volume: "off" as unknown as false }), bars), /layers\.volume/);
});

test("only the asked roles get a price tag, and every level keeps its line and name", () => {
  const levels = [{ price: 130, label: "ONH", role: "neutral" as const }, { price: 110, label: "PDL", role: "support" as const }];
  const svg = renderChartSvg(doc({ candles: true, levels }), bars, { pillRoles: ["support"] });
  assert.match(svg, />ONH</);
  assert.match(svg, />110\.00</);
  const tags = svg.slice(svg.indexOf('<g class="levels">'));
  assert.doesNotMatch(tags, />130\.00</);
  assert.equal((svg.match(/<g class="level-lines"[^>]*>(.*?)<\/g>/)![1].match(/<line /g) ?? []).length, 2);
});
