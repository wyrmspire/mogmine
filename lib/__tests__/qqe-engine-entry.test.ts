// QQE/MomoTV engine entry (front 4): the chart indicator engine must return the standalone
// calc's points bar-for-bar, honour its warm-up, and stay null when not requested.
// Synthetic candles only; no journal or market data. Parity with TradingView is NOT claimed.
import test from "node:test";
import assert from "node:assert/strict";
import { computeIndicators, qqeWarmupBars, selectWarmup, warmupNeed } from "../chart-svg/indicators.ts";
import { computeQqeMomo, QQE_MOMO_DEFAULT_SETTINGS } from "../qqe-momo.ts";
import type { Candle } from "../trades.ts";

const m = 60_000;
const start = Date.parse("2026-11-08T23:00:00Z");
const bar = (time: number, price: number): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume: 10 });
const series = (n: number) => Array.from({ length: n }, (_, i) => bar(start + i * m, 7000 + Math.sin(i / 7) * 12 + i * 0.05));

test("qqeWarmupBars matches the calc's stated need at defaults (102) and small settings", () => {
  assert.equal(qqeWarmupBars(), 102);
  assert.equal(qqeWarmupBars({ ...QQE_MOMO_DEFAULT_SETTINGS, rsiPeriod: 2, slowFactor: 1, qqeFactor: 1 }), 8);
});

test("engine QQE points equal the standalone calc on every visible bar", () => {
  const all = series(220);
  const warmup = all.slice(0, 120);
  const visible = all.slice(120);
  const engine = computeIndicators(warmup, visible, { qqe: true }, true, "1m");
  const direct = computeQqeMomo(all);
  assert.ok(engine.qqe);
  assert.equal(engine.qqe.length, visible.length);
  visible.forEach((_, i) => {
    assert.deepEqual(engine.qqe![i], direct.points[120 + i], `bar ${i}`);
  });
  assert.equal(engine.qqeCoverage?.status, "complete");
});

test("engine QQE is null when not requested, and cant-tell when history is too short", () => {
  const off = computeIndicators([], series(50), {}, true, "1m");
  assert.equal(off.qqe, null);
  assert.equal(off.qqeCoverage, null);
  const short = computeIndicators([], series(60), { qqe: true }, true, "1m");
  assert.ok(short.qqe);
  assert.ok(short.qqe.every((point) => point === null));
  assert.equal(short.qqeCoverage?.status, "cant-tell");
  assert.equal(short.qqeCoverage?.reason, "short-history");
  assert.equal(short.qqeCoverage?.barsRequired, 102);
});

test("warmupNeed and selectWarmup account for the QQE history need", () => {
  assert.equal(warmupNeed({ qqe: true }).qqeBars, 102);
  assert.equal(warmupNeed({}).qqeBars, 0);
  const prior = series(150);
  const firstVisible = start + 150 * m;
  const covered = selectWarmup(prior, firstVisible, warmupNeed({ qqe: true }));
  assert.equal(covered.complete, true);
  assert.ok(covered.bars.length >= 102);
  const short = selectWarmup(series(50), start + 50 * m, warmupNeed({ qqe: true }));
  assert.equal(short.complete, false);
});
