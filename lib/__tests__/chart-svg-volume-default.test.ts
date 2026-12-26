import assert from "node:assert/strict";
import { test } from "node:test";

import { renderChartSvg } from "../chart-svg/render.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { CHART_TOKENS } from "../chart-paint.ts";
import { DEFAULT_CARD_THEME } from "../shareCard.ts";

// A pre-open sliver next to an opening spike: on a linear scale the small
// bar is 1% of the pane height and unreadable; the default sqrt scale
// must lift it while an explicit linear opt-in keeps the old heights.
const BAR = 5 * 60_000;
const start = Date.parse("2026-03-04T14:30:00Z");
const bars = [
  { time: start, open: 100, high: 101, low: 99, close: 100, volume: 100 },
  { time: start + BAR, open: 100, high: 101, low: 99, close: 100, volume: 10_000 },
];
const doc: ChartDocument = {
  symbol: "MES", timeframe: "5m", width: 380, height: 520, theme: "dark",
  from: new Date(start).toISOString(), to: new Date(start + 2 * BAR).toISOString(),
  layers: { candles: true, volume: "pane" },
};

function volumeHeights(svg: string): number[] {
  const group = svg.match(/<g class="volume"[^>]*>([\s\S]*?)<\/g>/)?.[1] ?? "";
  return [...group.matchAll(/height="([0-9.]+)"/g)].map((m) => Number(m[1]));
}

test("default volume scale is sqrt: pre-open bar stays readable beside the spike", () => {
  const heights = volumeHeights(renderChartSvg(doc, bars));
  assert.equal(heights.length, 2);
  // sqrt(100/10000) = 0.1 of the tallest bar, not 0.01.
  assert.ok(heights[0] > heights[1] * 0.05, `small bar height ${heights[0]} vs spike ${heights[1]}`);
});

test("explicit linear volume scale keeps proportional heights", () => {
  const heights = volumeHeights(renderChartSvg(doc, bars, { volumeScale: "linear" }));
  assert.equal(heights.length, 2);
  assert.ok(heights[0] <= heights[1] * 0.02, `small bar height ${heights[0]} vs spike ${heights[1]}`);
});

test("default volume pane is labelled with the sqrt mark", () => {
  const svg = renderChartSvg(doc, bars);
  assert.ok(svg.includes("√"), "pane scale label should carry the sqrt mark by default");
});

test("volume overlay shares the main price plot instead of reserving a separate strip", () => {
  const repNoVol = emptyReport();
  const repOverlay = emptyReport();
  renderChartSvg({ ...doc, layers: { candles: true, volume: false } }, bars, { report: repNoVol });
  const svg = renderChartSvg({ ...doc, layers: { candles: true, volume: "overlay" } }, bars, { report: repOverlay });
  assert.ok(repOverlay.plot && repNoVol.plot, "render should populate plot geometry");
  assert.equal(repOverlay.plot.bottom, repNoVol.plot.bottom, "overlay must not shrink the candle plot bottom");
  assert.ok(!svg.includes("√"), "overlay has no separate volume-pane scale label");
  const group = svg.match(/<g class="volume"[^>]*>([\s\S]*?)<\/g>/)?.[1] ?? "";
  const rects = [...group.matchAll(/y="([0-9.]+)"[^>]*height="([0-9.]+)"/g)];
  assert.equal(rects.length, 2);
  for (const [, yStr, hStr] of rects) {
    const bottom = Number(yStr) + Number(hStr);
    assert.ok(Math.abs(bottom - repOverlay.plot.bottom) < 0.5, `volume bar bottom ${bottom} should align with plot bottom ${repOverlay.plot.bottom}`);
  }
});

test("shareCard default theme uses the blue session VWAP token", () => {
  assert.equal(DEFAULT_CARD_THEME.vwap, CHART_TOKENS.line.vwap);
});
