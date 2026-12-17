// QQEMoMoTV calculation: hand-checked against the Pine v4 source Chris supplied 2026-12-17
// (MogSort indicators/qqemomotv.pine). Synthetic closes only; no journal or market data.
import test from "node:test";
import assert from "node:assert/strict";
import { QQE_MOMO_CALC_VERSION, QQE_MOMO_DEFAULT_SETTINGS, computeQqeMomo } from "../qqe-momo.ts";

const bars = (closes: readonly number[]) => closes.map((close, i) => ({ time: i * 300_000, close }));
const near = (actual: number, expected: number, label: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

test("defaults are the supplied script's slow settings, bands 33/50/67", () => {
  assert.deepEqual(QQE_MOMO_DEFAULT_SETTINGS, {
    rsiPeriod: 20, slowFactor: 5, qqeFactor: 4.236, oversoldBand: 33, midBand: 50, overboughtBand: 67,
  });
});

test("default warm-up: first point at bar index 101, nulls before, reason when too short", () => {
  const closes = Array.from({ length: 160 }, (_, i) => 7000 + Math.sin(i / 7) * 12 + i * 0.05);
  const result = computeQqeMomo(bars(closes));
  assert.equal(result.calcVersion, QQE_MOMO_CALC_VERSION);
  assert.equal(result.firstPointIndex, 101);
  assert.ok(result.points.slice(0, 101).every((point) => point === null));
  assert.ok(result.points.slice(101).every((point) => point !== null));
  assert.equal(result.unavailableReason, null);
  const short = computeQqeMomo(bars(closes.slice(0, 60)));
  assert.equal(short.firstPointIndex, null);
  assert.match(short.unavailableReason ?? "", /warm-up \(60 available\)/);
  // Boundary: 102 bars is exactly enough (first point index 101), 101 is not,
  // and the reason names 102, not 103.
  const exact = computeQqeMomo(bars(closes.slice(0, 102)));
  assert.equal(exact.firstPointIndex, 101);
  const oneShort = computeQqeMomo(bars(closes.slice(0, 101)));
  assert.equal(oneShort.firstPointIndex, null);
  assert.match(oneShort.unavailableReason ?? "", /at least 102 bars/);
});

test("constant closes: RSI 50, zero band distance, trailing line on rsi_ma, MoMo up", () => {
  const result = computeQqeMomo(bars(Array.from({ length: 140 }, () => 7000)));
  for (const point of result.points.slice(101)) {
    assert.ok(point);
    near(point.rsiMa, 50, "rsiMa");
    near(point.fastAtrRsiTl, 50, "fastAtrRsiTl");
    assert.equal(point.momo, "up");
    assert.equal(point.buyCross, false);
    assert.equal(point.sellCross, false);
  }
});

test("hand-checked small settings: RSI(2) Wilder values flow through rsi_ma unsmoothed at slow factor 1", () => {
  // closes alternate 10,11,...: changes +1,-1,+1,-1. RSI(2): bar2 = 50 (avg gain = avg loss = 0.5),
  // bar3 = 75 (0.75/0.25), bar4 = 37.5 (0.375/0.625). Slow factor 1 makes rsi_ma = RSI.
  // Wilder period 3, QQE factor 1: atr_rsi from bar3 is 25, 37.5, 31.25, ...; first dar lands
  // at bar 2 + 1 + 2 + 2 = 7, so points start there and rsi_ma still reads the raw RSI values.
  const closes = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 10 : 11));
  const result = computeQqeMomo(bars(closes), { ...QQE_MOMO_DEFAULT_SETTINGS, rsiPeriod: 2, slowFactor: 1, qqeFactor: 1 });
  assert.equal(result.firstPointIndex, 7);
  const at = (i: number) => {
    const point = result.points[i];
    assert.ok(point, `point ${i}`);
    return point;
  };
  // RSI continues: bar5 avg gain (0.375+1)/2=0.6875, avg loss 0.3125 -> 68.75; bar6 -> 34.375;
  // bar7 -> 67.1875; bar8 -> 33.59375. (Wilder: avg = (avg + new) / 2 at period 2.)
  near(at(7).rsiMa, 67.1875, "rsiMa bar7");
  near(at(8).rsiMa, 33.59375, "rsiMa bar8");
  assert.equal(at(8).midCross, true);
  for (let i = 7; i < 40; i += 1) {
    const point = at(i);
    assert.ok(point.longBand <= point.rsiMa && point.rsiMa <= point.shortBand, `bands bracket rsi_ma at ${i}`);
    assert.equal(point.fastAtrRsiTl, point.trend === 1 ? point.longBand : point.shortBand);
  }
});

test("rise then fall: MoMo up in the rise, a sell cross and down MoMo after the turn", () => {
  const closes = [
    ...Array.from({ length: 150 }, (_, i) => 7000 + i * 2 + Math.sin(i / 5) * 3),
    ...Array.from({ length: 150 }, (_, i) => 7300 - i * 3 + Math.sin(i / 5) * 3),
  ];
  const result = computeQqeMomo(bars(closes));
  const points = result.points.filter((point) => point !== null);
  assert.ok(points.length > 150);
  assert.ok(points.slice(0, 40).some((point) => point.momo === "up" && point.rsiMa > 67));
  assert.ok(points.some((point) => point.sellCross), "expected a sell cross after the turn");
  const last = points.at(-1);
  assert.ok(last);
  assert.equal(last.momo, "down");
  assert.ok(last.rsiMa < 33);
});

test("invalid settings are refused by name, never guessed", () => {
  const result = computeQqeMomo(bars([1, 2, 3]), { ...QQE_MOMO_DEFAULT_SETTINGS, rsiPeriod: 0 });
  assert.equal(result.unavailableReason, "RSI period must be a positive integer");
  assert.ok(result.points.every((point) => point === null));
});
