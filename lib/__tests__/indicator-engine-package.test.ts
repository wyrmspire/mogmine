import test from "node:test";
import assert from "node:assert/strict";
import { alignPointsToBars, computeSessionIndicators, emaSeries, openingRange, overnightVwap, SESSION_INDICATORS_CALC_VERSION, valueArea, weeklyVwap } from "../session-indicators.ts";
import { VWAP_CALC_VERSION } from "../chart-svg/indicators.ts";
import { INDICATORS_CALC_VERSION } from "../agent/levels.ts";
import { tradeSessionVwapReport, vwapBandsOnBars, vwapOnBars } from "../chart-indicators.ts";
import { computeIndicators, seedAnchor, selectWarmup, warmupNeed } from "../chart-svg/indicators.ts";
import { loadWarmup } from "../chart-svg/resolve.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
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
  const bandsOnly = parseChartDocument({ ...base, layers: { candles: true, vwap_bands: true, vwap: false } });
  assert.ok(bandsOnly.ok);
  if (!bandsOnly.ok) return;
  const svgBands = renderChartSvg(bandsOnly.value, bars);
  assert.equal(svgBands.match(/class="vwap-band"/g)?.length, 4);
  assert.equal(svgBands.match(/class="vwap"/g)?.length ?? 0, 0);
});

// Chart-surfaces slice 2 (one computation layer): the interactive chart, the SVG easel and the agent
// API must report one calc version and identical VWAP/band values bar for bar, not just at the last bar.
test("one computation layer: every surface reports the same VWAP calc version", () => {
  const candles = Array.from({ length: 5 }, (_, i) => bar(globex + i * m, 100 + i));
  const engine = computeSessionIndicators(candles, { symbol: "MES", timeframe: "1m", asOf: globex + 5 * m, anchor: "globex" });
  assert.equal(engine?.calcVersion, SESSION_INDICATORS_CALC_VERSION);
  assert.equal(VWAP_CALC_VERSION, SESSION_INDICATORS_CALC_VERSION);
  assert.equal(INDICATORS_CALC_VERSION, SESSION_INDICATORS_CALC_VERSION);
});

test("one computation layer: interactive and easel VWAP/bands agree on every bar of a session", () => {
  // Varying price and volume, with zero-volume bars mixed in once the cumulative is running.
  const candles = Array.from({ length: 180 }, (_, i) =>
    bar(globex + i * m, 100 + Math.sin(i / 9) * 3 + i / 50, i > 0 && i % 17 === 0 ? 0 : 5 + (i * 7) % 23));
  const trade = { symbol: "MES", entry_time: new Date(globex).toISOString() };
  const chart = tradeSessionVwapReport(trade, candles, "1m", "globex");
  assert.ok(chart);
  const svg = computeIndicators([], candles, { vwap: true, vwap_bands: true }, true, "1m");
  const chartVwap = vwapOnBars(chart.points, candles, "1m");
  const chartBands = vwapBandsOnBars(chart.bands, candles, "1m");
  assert.equal(chartVwap.length, candles.length);
  candles.forEach((candle, i) => {
    assert.equal(svg.vwap?.[i], chartVwap[i].value, `vwap bar ${i}`);
    assert.deepEqual(svg.vwapBands?.[i],
      { upper1: chartBands[i].upper1, lower1: chartBands[i].lower1, upper2: chartBands[i].upper2, lower2: chartBands[i].lower2 },
      `bands bar ${i}`);
    assert.equal(chartVwap[i].time, candle.time);
  });
});

test("one computation layer: easel 1m-to-5m projection equals interactive 5m alignment on complete source", () => {
  const candles = Array.from({ length: 120 }, (_, i) => bar(globex + i * m, 100 + Math.cos(i / 7) * 2, 4 + (i * 5) % 19));
  const visible5m = Array.from({ length: 24 }, (_, i) => bar(globex + i * 5 * m, 100));
  const trade = { symbol: "MES", entry_time: new Date(globex).toISOString() };
  const chart = tradeSessionVwapReport(trade, candles, "1m", "globex");
  assert.ok(chart);
  const interactive = vwapBandsOnBars(chart.bands, visible5m, "5m");
  const easel = computeIndicators([], visible5m, { vwap: true, vwap_bands: true }, true, "5m",
    { source1m: candles, requireFullSessionVwap: true });
  assert.equal(interactive.length, visible5m.length);
  visible5m.forEach((_, i) => {
    assert.equal(easel.vwap?.[i], interactive[i].value, `5m vwap bar ${i}`);
    assert.deepEqual(easel.vwapBands?.[i],
      { upper1: interactive[i].upper1, lower1: interactive[i].lower1, upper2: interactive[i].upper2, lower2: interactive[i].lower2 },
      `5m bands bar ${i}`);
  });
});

test("one computation layer: the inside-bar vs carry policy difference is explicit, not accidental", () => {
  // One point known at globex+1m; the next displayed bar opens at globex+5m, after it.
  const points = [{ time: globex + m, value: 100 }];
  const bars = [{ time: globex }, { time: globex + 5 * m }];
  // Easel (carry): the last known point is held across the later bar.
  assert.deepEqual(alignPointsToBars(points, bars, m, true).map((p) => p?.value ?? null), [100, 100]);
  // Interactive (inside-bar): a point that fell before the bar opened is not drawn on that bar.
  assert.deepEqual(alignPointsToBars(points, bars, m, false).map((p) => p?.value ?? null), [100, null]);
  // Neither policy ever looks ahead: a bar closing before the point is known gets null.
  assert.deepEqual(alignPointsToBars(points, [{ time: globex - 5 * m }], 5 * m, true), [null]);
});

// Weekly VWAP vs EMA seed (board row weekly-vwap-ema-history; evidence
// coordination/2026-12-25-2246-codex-chatgpt-nerdout57-chart-evidence.md): on a Friday 1m chart,
// turning EMA 200 on must not drop Monday/Tuesday from the weekly VWAP. The EMA seed anchor for
// 1m/200 is the Wednesday session open, so a warm-up that starts at the anchor loses the first
// two sessions of the week while still reporting complete on the unfiltered input.
test("weekly VWAP warm-up keeps the week open alongside the EMA seed anchor (Friday 1m)", async () => {
  const sessionDates = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"];
  const priceFor = (date: string) => (date === "2026-11-09" || date === "2026-11-10" ? 50 : 100);
  const week: Candle[] = [];
  for (const date of sessionDates) {
    const { open, close } = equityIndexSessionBounds(date);
    for (let time = open; time < close; time += m) week.push(bar(time, priceFor(date), 10));
  }
  const mondayOpen = equityIndexSessionBounds("2026-11-09").open;
  const fridayOpen = equityIndexSessionBounds("2026-11-13").open;
  const visible = week.filter((b) => b.time >= fridayOpen).slice(0, 30);
  const firstVisible = visible[0].time;
  const prior = week.filter((b) => b.time < firstVisible);
  const need = warmupNeed({ weekly_vwap: true, ema: [200] });
  const anchor = seedAnchor(firstVisible, "1m", 200);
  assert.equal(anchor, equityIndexSessionBounds("2026-11-11").open, "the 1m EMA 200 seed anchor is the Wednesday session open");

  // With EMA on, the returned slice still starts at the week open and is honestly complete.
  const withEma = selectWarmup(prior, firstVisible, need, anchor);
  assert.equal(withEma.bars[0]?.time, mondayOpen);
  assert.equal(withEma.complete, true);
  // With EMA off, the same week is retained.
  const withoutEma = selectWarmup(prior, firstVisible, warmupNeed({ weekly_vwap: true }));
  assert.equal(withoutEma.bars[0]?.time, mondayOpen);
  assert.equal(withoutEma.complete, true);

  // Weekly centre and bands from the EMA-on slice match the full-week reference, and the EMA-off slice.
  const reference = weeklyVwap([...prior, ...visible], m).at(-1)!;
  const fromWithEma = weeklyVwap([...withEma.bars, ...visible], m).at(-1)!;
  const fromWithoutEma = weeklyVwap([...withoutEma.bars, ...visible], m).at(-1)!;
  assert.deepEqual(fromWithEma, reference);
  assert.deepEqual(fromWithoutEma, reference);
  assert.ok(reference.value < 100, "the reference really includes the 50-priced Monday/Tuesday bars");

  // The EMA still matches its own anchor-seeded reference (the extra weekly history has decayed
  // out of the seed by Friday: (1 - 2/201)^2760 is below 1e-11).
  const anchorBars = prior.filter((b) => b.time >= anchor);
  const emaReference = emaSeries([...anchorBars, ...visible], 200).slice(anchorBars.length).map((point) => point?.value ?? null);
  const emaActual = computeIndicators(withEma.bars, visible, { ema: [200] }, true, "1m").ema[0].values;
  assert.equal(emaActual.length, emaReference.length);
  emaActual.forEach((value, i) => {
    assert.ok(value !== null && emaReference[i] !== null, `ema bar ${i} present`);
    assert.ok(Math.abs(value! - emaReference[i]!) < 1e-6, `ema bar ${i}: ${value} vs anchor reference ${emaReference[i]}`);
  });

  // Withholding Monday reports incomplete week coverage, judged on the returned slice.
  const tuesdayOpen = equityIndexSessionBounds("2026-11-10").open;
  const short = selectWarmup(prior.filter((b) => b.time >= tuesdayOpen), firstVisible, need, anchor);
  assert.equal(short.bars[0]?.time, tuesdayOpen);
  assert.equal(short.complete, false);

  // loadWarmup keeps loading past the EMA anchor to the week open, and still reports the EMA
  // anchor as the seed anchor.
  const REAL = new YahooFinanceProvider();
  const provider: MarketDataProvider = {
    name: "yahoo_finance",
    resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s),
    supportsTickData: () => false,
    async getCandles() { return week.map((b) => ({ ...b })); },
  };
  const loader = createCandleLoader({ provider, now: () => Date.parse("2026-12-01T12:00:00Z") });
  const doc = { symbol: "MES", timeframe: "1m", layers: { weekly_vwap: true, ema: [200] } } as unknown as ChartDocument;
  const loaded = await loadWarmup(loader, doc, firstVisible, need, "tok");
  assert.equal(loaded.bars[0]?.time, mondayOpen);
  assert.equal(loaded.complete, true);
  assert.equal(loaded.seedAnchor, anchor);
});
