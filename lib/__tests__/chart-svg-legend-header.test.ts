// chart-legend-overlaps-title: at 380px wide with VWAP, EMA and QQE on, the legend was
// drawn on the same row as the chart subtitle and the two texts collided. The renderer now
// gives the legend its own header row when the subtitle cannot fit beside it.
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import type { Candle } from "../trades.ts";

const MIN5 = 5 * 60_000;
const START = Date.parse("2026-11-09T14:30:00Z");
const bar = (time: number, price: number): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume: 10 });
const series = (n: number) => Array.from({ length: n }, (_, i) => bar(START + i * MIN5, 7000 + Math.sin(i / 7) * 12 + i * 0.05));

function doc(width: number): ChartDocument {
  const parsed = parseChartDocument({
    symbol: "mes", timeframe: "5m", title: "MES morning plan",
    from: new Date(START).toISOString(), to: new Date(START + 400 * MIN5).toISOString(),
    width, height: 480, layers: { candles: true, vwap: true, ema: [20, 200], qqe: true },
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function headerTexts(svg: string): Array<{ x: number; y: number; text: string }> {
  const out: Array<{ x: number; y: number; text: string }> = [];
  for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="10\.5"[^>]*>([^<]+)<\/text>/g)) {
    out.push({ x: Number(m[1]), y: Number(m[2]), text: m[3] });
  }
  return out;
}

test("phone width: legend sits on its own row, clear of the title and subtitle", () => {
  const all = series(240);
  const svg = renderChartSvg(doc(380), all.slice(140), { warmup: all.slice(0, 140) });
  const head = headerTexts(svg);
  const subtitle = head.find((h) => h.text.includes("CT"));
  assert.ok(subtitle, "subtitle present");
  const legendNames = ["VWAP", "EMA 20", "EMA 200", "QQE"];
  for (const name of legendNames) {
    const entry = head.find((h) => h.text === name);
    assert.ok(entry, `legend entry ${name} present`);
    assert.notEqual(entry.y, subtitle.y, `${name} must not share the subtitle row at 380px`);
    assert.ok(entry.y > subtitle.y, `${name} legend row is below the subtitle`);
  }
  assert.ok(svg.includes("MES morning plan"), "title still rendered");
});

test("desktop width: legend still shares the subtitle row (no extra header row)", () => {
  const all = series(240);
  const svg = renderChartSvg(doc(800), all.slice(140), { warmup: all.slice(0, 140) });
  const head = headerTexts(svg);
  const subtitle = head.find((h) => h.text.includes("CT"));
  assert.ok(subtitle, "subtitle present");
  const vwap = head.find((h) => h.text === "VWAP");
  assert.ok(vwap, "VWAP legend present");
  assert.equal(vwap.y, subtitle.y);
});
