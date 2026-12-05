import test from "node:test";
import assert from "node:assert/strict";
import { computeSessionIndicators, openingRange } from "../session-indicators.ts";
import { parseChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { buildRenderManifest } from "../chart-svg/manifest.ts";
import { buildTelemetry, emptyReport } from "../chart-svg/telemetry.ts";
import type { Candle } from "../trades.ts";

// Wave 27 A: the opening range carries its completeness, and the chart never presents a
// developing or gappy range as final - the drawn label says "(incomplete)", the telemetry
// and the manifest record the state.

const m = 60_000;
const rth = Date.parse("2026-11-09T14:30:00Z");
const globex = Date.parse("2026-11-08T23:00:00Z");
const bar = (time: number, price: number, volume = 10): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume });
const minutesOf = (from: number, count: number, step = m) => Array.from({ length: count }, (_, i) => bar(from + i * step, 100 + i / 10));

test("engine: a full window is complete, for both ranges and coarser bars", () => {
  const bars = minutesOf(rth, 31);
  assert.equal(openingRange(bars, rth, m, 15)?.complete, true);
  assert.equal(openingRange(bars, rth, m, 30)?.complete, true);
  const fiveMin = minutesOf(rth, 6, 5 * m);
  assert.equal(openingRange(fiveMin, rth, 5 * m, 15)?.complete, true);
  assert.equal(openingRange(fiveMin, rth, 5 * m, 30)?.complete, true);
});

test("engine: missing bars make the range incomplete, wherever the hole is", () => {
  const full = minutesOf(rth, 20);
  const drop = (idx: number) => full.filter((_, i) => i !== idx);
  assert.equal(openingRange(drop(0), rth, m, 15)?.complete, false, "first bar missing");
  assert.equal(openingRange(drop(7), rth, m, 15)?.complete, false, "middle bar missing");
  assert.equal(openingRange(drop(14), rth, m, 15)?.complete, false, "last bar missing");
  // Values still come from the bars present - the flag, not silence, carries the caveat.
  const gappy = openingRange(drop(7), rth, m, 15);
  assert.ok(gappy && gappy.high > gappy.low);
});

test("engine: a window that has not closed yet is incomplete (developing)", () => {
  const partial = minutesOf(rth, 10);
  const range = openingRange(partial, rth, m, 15);
  assert.ok(range);
  assert.equal(range.complete, false);
});

test("engine: computeSessionIndicators surfaces the flag on both ranges", () => {
  const session = minutesOf(globex, Math.round((rth + 20 * m - globex) / m) + 1);
  const opts = { symbol: "MES" as const, timeframe: "1m" as const, asOf: rth + 20 * m, anchor: "globex" as const, gapPolicy: "available" as const };
  const complete = computeSessionIndicators(session, opts);
  assert.equal(complete?.openingRange.fifteen?.complete, true);
  assert.equal(complete?.openingRange.thirty?.complete, false, "only 20 RTH bars exist, so OR30 is still developing");
  const gappy = session.filter((b) => b.time !== rth + 7 * m);
  assert.equal(computeSessionIndicators(gappy, opts)?.openingRange.fifteen?.complete, false);
});

function renderOr(bars: Candle[], minutes: 15 | 30 = 15) {
  const parsed = parseChartDocument({
    symbol: "MES", timeframe: "1m",
    from: new Date(rth).toISOString(), to: new Date(rth + 20 * m).toISOString(),
    width: 600, height: 300, layers: { candles: true, opening_range: minutes },
  });
  assert.ok(parsed.ok);
  if (!parsed.ok) throw new Error("document refused");
  const report = emptyReport();
  const svg = renderChartSvg(parsed.value, bars, { report });
  return { svg, report, doc: parsed.value };
}

test("render: a complete opening range draws unmarked", () => {
  const { svg, report } = renderOr(minutesOf(rth, 20));
  assert.match(svg, /class="opening-range"/);
  assert.match(svg, />OR15</);
  assert.doesNotMatch(svg, /\(incomplete\)/);
  assert.deepEqual(report.openingRange, { minutes: 15, complete: true });
  assert.deepEqual(buildTelemetry(report).opening_range, { minutes: 15, complete: true });
});

test("render: a gappy opening range is labelled incomplete in the picture and the telemetry", () => {
  const bars = minutesOf(rth, 20).filter((_, i) => i !== 7);
  const { svg, report } = renderOr(bars);
  assert.match(svg, /class="opening-range incomplete"/);
  assert.match(svg, />OR15 \(incomplete\)</);
  assert.deepEqual(report.openingRange, { minutes: 15, complete: false });
  assert.deepEqual(buildTelemetry(report).opening_range, { minutes: 15, complete: false });
});

test("render: a still-developing opening range is labelled incomplete", () => {
  const { svg, report } = renderOr(minutesOf(rth, 10));
  assert.match(svg, />OR15 \(incomplete\)</);
  assert.deepEqual(report.openingRange, { minutes: 15, complete: false });
});

test("manifest: the opening-range state is recorded when the pipeline supplies it", () => {
  const { doc } = renderOr(minutesOf(rth, 20));
  const manifest = buildRenderManifest({
    doc, bars: minutesOf(rth, 20), provider: "test",
    warmup: { bars: 0, complete: true },
    indicators: { opening_range: { minutes: 15, complete: false } },
  });
  assert.deepEqual(manifest.indicators, { opening_range: { minutes: 15, complete: false } });
  const bare = buildRenderManifest({ doc, bars: [], provider: "test", warmup: { bars: 0, complete: true } });
  assert.equal(bare.indicators, undefined, "no indicator state, no manifest field");
});
