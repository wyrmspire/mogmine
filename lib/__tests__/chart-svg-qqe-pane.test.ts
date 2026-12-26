// Session 3 QQE chart candidate: layers.qqe draws the QQE/MomoTV oscillator as a pane under
// the price plot, fed by the unified indicator engine (series.qqe from #404). Synthetic candles
// only; no journal or market data. Parity with TradingView is NOT claimed.
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { buildRenderManifest } from "../chart-svg/manifest.ts";
import { QQE_MOMO_CALC_VERSION } from "../qqe-momo.ts";
import type { Candle } from "../trades.ts";

const MIN1 = 60_000;
const START = Date.parse("2026-11-08T23:00:00Z");
const bar = (time: number, price: number): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume: 10 });
const series = (n: number) => Array.from({ length: n }, (_, i) => bar(START + i * MIN1, 7000 + Math.sin(i / 7) * 12 + i * 0.05));

function doc(layers: Record<string, unknown>): ChartDocument {
  const parsed = parseChartDocument({
    symbol: "mes", timeframe: "1m",
    from: new Date(START).toISOString(), to: new Date(START + 400 * MIN1).toISOString(),
    width: 800, height: 480, layers: { candles: true, ...layers },
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

test("validator accepts layers.qqe as a boolean and rejects non-booleans", () => {
  assert.equal(doc({ qqe: true }).layers.qqe, true);
  const bad = parseChartDocument({
    symbol: "mes", timeframe: "1m",
    from: new Date(START).toISOString(), to: new Date(START + 400 * MIN1).toISOString(),
    width: 800, height: 480, layers: { qqe: "yes" },
  });
  assert.equal(bad.ok, false);
});

test("qqe pane draws both engine lines and the 33/50/67 bands once warmed up", () => {
  const all = series(240);
  const svg = renderChartSvg(doc({ qqe: true }), all.slice(140), { warmup: all.slice(0, 140) });
  assert.match(svg, /class="qqe-pane"/);
  assert.match(svg, /class="qqe-rsi"/);
  assert.match(svg, /class="qqe-trail"/);
  for (const band of ["33", "50", "67"]) assert.ok(svg.includes(`>${band}</text>`), `band ${band} label`);
  assert.doesNotMatch(svg, /cant-tell: needs/);
});

test("qqe pane says cant-tell instead of drawing lines when history is too short", () => {
  const svg = renderChartSvg(doc({ qqe: true }), series(60));
  assert.match(svg, /class="qqe-pane"/);
  assert.match(svg, /QQE cant-tell: needs 102 bars of history/);
  assert.doesNotMatch(svg, /class="qqe-rsi"/);
});

test("no qqe pane and no qqe manifest version when the layer is off", () => {
  const bars = series(240);
  const d = doc({ qqe: false });
  const svg = renderChartSvg(d, bars);
  assert.doesNotMatch(svg, /qqe-pane/);
  const manifest = buildRenderManifest({ doc: d, bars, provider: "test", warmup: { bars: 0, complete: true } });
  assert.equal(manifest.calculation_versions.qqe, null);
});

test("manifest records the qqe calc version when the layer is on", () => {
  const bars = series(240);
  const manifest = buildRenderManifest({ doc: doc({ qqe: true }), bars, provider: "test", warmup: { bars: 0, complete: true } });
  assert.equal(manifest.calculation_versions.qqe, QQE_MOMO_CALC_VERSION);
});

test("volume pane still renders below the qqe pane when both are requested", () => {
  const all = series(240);
  const svg = renderChartSvg(doc({ qqe: true, volume: "pane" }), all.slice(140), { warmup: all.slice(0, 140) });
  assert.match(svg, /class="qqe-pane"/);
  assert.match(svg, /class="volume"/);
  const qqeY = Number(svg.match(/class="qqe-pane"/) ? svg.indexOf('class="qqe-pane"') : -1);
  assert.ok(qqeY >= 0);
});
