import test from "node:test";
import assert from "node:assert/strict";
import { computeSessionIndicators, openingRange, overnightVwap, valueArea, weeklyVwap } from "../session-indicators.ts";
import { tradeSessionVwapReport, vwapBandsOnBars, vwapOnBars } from "../chart-indicators.ts";
import { computeIndicators, selectWarmup } from "../chart-svg/indicators.ts";
import { equityIndexSessionBounds } from "../session.ts";
import { computeEma200 } from "../ema.ts";
import { parseChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import type { Candle } from "../trades.ts";

const m = 60_000;
const rth = Date.parse("2026-11-09T14:30:00Z");
const globex = Date.parse("2026-11-08T23:00:00Z");
const bar = (time: number, price: number, volume = 10): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume });

test("cross-surface VWAP and bands use identical engine values", () => {
  const candles = Array.from({ length: 20 }, (_, i) => bar(rth + i * m, 100 + i / 10, 10 + i));
  const trade = { symbol: "MES", entry_time: new Date(rth).toISOString() };
  const chart = tradeSessionVwapReport(trade, candles, "1m", "rth");
  assert.ok(chart);
  const svg = computeIndicators([], candles, { vwap: true }, true, "1m");
  const chartVwap = vwapOnBars(chart.points, candles, "1m");
  const chartBands = vwapBandsOnBars(chart.bands, candles, "1m");
  assert.equal(svg.vwap?.at(-1), chartVwap.at(-1)?.value);
  assert.deepEqual(svg.vwapBands?.at(-1), { upper1: chartBands.at(-1)!.upper1, lower1: chartBands.at(-1)!.lower1, upper2: chartBands.at(-1)!.upper2, lower2: chartBands.at(-1)!.lower2 });
});

test("package windows provide weekly reset, overnight bounds, opening ranges, and value area", () => {
  const monday = Array.from({ length: 4 }, (_, i) => bar(globex + i * m, 100 + i));
  const nextWeek = Array.from({ length: 2 }, (_, i) => bar(Date.parse("2026-11-15T23:00:00Z") + i * m, 200 + i));
  assert.equal(weeklyVwap(monday, m).at(-1)!.value, (100 * 10 + 101 * 10 + 102 * 10 + 103 * 10) / 40);
  assert.equal(weeklyVwap(nextWeek, m).at(0)!.value, 200);
  const overnight = overnightVwap([...Array.from({ length: 3 }, (_, i) => bar(globex + i * m, 100)), bar(rth, 999)], m, globex, rth);
  assert.ok(overnight.every((point) => point.time <= rth));
  assert.equal(overnight.find((point) => point.time > rth), undefined);
  const opening = Array.from({ length: 31 }, (_, i) => bar(rth + i * m, 100 + i));
  assert.equal(openingRange(opening, rth, m, 15)?.high, 115);
  assert.equal(openingRange(opening, rth, m, 30)?.high, 130);
  assert.deepEqual(valueArea([bar(rth, 100, 7), bar(rth + m, 101, 3)], 0.25), { poc: 100, val: 100, vah: 100 });
});

test("generic EMA is the same recipe used by EMA-200", () => {
  const candles = Array.from({ length: 705 }, (_, i) => bar(globex + i * m, 100 + i / 10));
  const result = computeEma200(candles, "1m");
  const renderer = computeIndicators([], candles, { ema: [200] }, true, "1m");
  assert.equal(renderer.ema[0].values.at(-1), result.points.at(-1)?.value);
});

test("document easel options validate and render bands plus settlement only when PDC resolves", () => {
  const parsed = parseChartDocument({ symbol: "MES", timeframe: "1m", from: new Date(rth).toISOString(), to: new Date(rth + 20 * m).toISOString(), width: 600, height: 300, layers: { candles: true, vwap: true, vwap_bands: true, settlement_zone: true, levels: [{ price: 99, label: "PDC", role: "neutral" }] } });
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const svg = renderChartSvg(parsed.value, Array.from({ length: 20 }, (_, i) => bar(rth + i * m, 100 + i / 10)));
  assert.match(svg, /class="vwap-band/);
  assert.match(svg, /class="settlement-zone/);
  const absent = { ...parsed.value, layers: { ...parsed.value.layers, levels: [] } };
  assert.doesNotMatch(renderChartSvg(absent, Array.from({ length: 20 }, (_, i) => bar(rth + i * m, 100 + i / 10))), /class="settlement-zone/);
});

test("weekly VWAP warm-up reaches back to the week Monday session open", () => {
  const friday = Date.parse("2026-11-13T15:00:00Z");
  const mondayOpen = equityIndexSessionBounds("2026-11-09").open;
  const hourly = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / (60 * m)) }, (_, i) => bar(from + i * 60 * m, 100));
  const covered = selectWarmup(hourly(mondayOpen, friday), friday, { emaBars: 0, vwap: false, weeklyVwap: true });
  assert.equal(covered.bars[0]?.time, mondayOpen);
  assert.equal(covered.complete, true);
  const wednesdayOpen = equityIndexSessionBounds("2026-11-11").open;
  const short = selectWarmup(hourly(wednesdayOpen, friday), friday, { emaBars: 0, vwap: false, weeklyVwap: true });
  assert.equal(short.complete, false);
});

test("VWAP bands render exactly once, with or without the VWAP line", () => {
  const bars = Array.from({ length: 20 }, (_, i) => bar(rth + i * m, 100 + i / 10));
  const base = { symbol: "MES", timeframe: "1m", from: new Date(rth).toISOString(), to: new Date(rth + 20 * m).toISOString(), width: 600, height: 300 };
  const both = parseChartDocument({ ...base, layers: { candles: true, vwap: true, vwap_bands: true } });
  assert.ok(both.ok);
  if (!both.ok) return;
  const svgBoth = renderChartSvg(both.value, bars);
  assert.equal(svgBoth.match(/class="vwap-band"/g)?.length, 4);
  assert.equal(svgBoth.match(/class="vwap"/g)?.length, 1);
  const bandsOnly = parseChartDocument({ ...base, layers: { candles: true, vwap_bands: true } });
  assert.ok(bandsOnly.ok);
  if (!bandsOnly.ok) return;
  const svgBands = renderChartSvg(bandsOnly.value, bars);
  assert.equal(svgBands.match(/class="vwap-band"/g)?.length, 4);
  assert.equal(svgBands.match(/class="vwap"/g)?.length ?? 0, 0);
});
