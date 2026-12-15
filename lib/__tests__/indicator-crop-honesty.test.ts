import assert from "node:assert/strict";
import { test } from "node:test";
import { computeIndicators, selectWarmup, sessionOpenOf } from "../chart-svg/indicators.ts";
import { blindToDrillCard } from "../scenario/blind-card.ts";
import { cardDocument, cardPicture } from "../scenario/drill-chart.ts";
import { hasRealVolume } from "../volume.ts";

const at = Date.parse("2026-04-21T15:00:00Z");

const fullTape = Array.from({ length: 1020 }, (_, i) => {
  const p = i < 630 ? 6000 : 6010;
  return { epoch_ms: at - (1020 - i) * 60_000, open: p, high: p, low: p, close: p, volume: 10, timeframe_minutes: 1 };
});

test("full-session 1020-bar tape gives identical VWAP and EMA200 across viewport crops", () => {
  const card = blindToDrillCard("synthetic-full", { visible_bars: fullTape, decision_known_at_ms: at, reference_close: 6010 });
  assert.ok(card);
  const results = [900, 600, 360].map((width) => {
    const { bars, warmup, doc, source1m, requireFullSessionVwap } = cardDocument(card, "5m", width, 400);
    return computeIndicators(warmup, bars, doc.layers, hasRealVolume(bars), doc.timeframe, { source1m, requireFullSessionVwap });
  });
  for (const r of results) {
    assert.ok(Math.abs(r.vwap!.at(-1)! - 6003.823529411765) < 1e-9);
    assert.ok(Math.abs(r.ema[0].values.at(-1)! - 6003.947028551027) < 1e-9);
    assert.equal(r.vwapCoverage?.status, "complete");
    assert.equal(r.emaCoverage[0].status, "complete");
  }
});

test("cropped 390-bar tape reports honest cant-tell for truncated VWAP and short EMA200", () => {
  const card = blindToDrillCard("synthetic-crop", { visible_bars: fullTape.slice(-390), decision_known_at_ms: at, reference_close: 6010 });
  assert.ok(card);
  const { bars, warmup, doc, source1m, requireFullSessionVwap } = cardDocument(card, "5m", 900, 400);
  const r = computeIndicators(warmup, bars, doc.layers, hasRealVolume(bars), doc.timeframe, { source1m, requireFullSessionVwap });
  assert.equal(r.vwap?.at(-1), null);
  assert.equal(r.vwapCoverage?.status, "cant-tell");
  assert.equal(r.vwapCoverage?.reason, "session-truncated");
  assert.deepEqual(r.emaCoverage[0], { period: 200, status: "cant-tell", reason: "short-history", barsAvailable: 78, barsRequired: 200 });

  const pic = cardPicture(card, "5m", 900, 400, []);
  assert.match(pic.svg, /VWAP \(cant-tell\)/);
  assert.match(pic.svg, /EMA 200 \(cant-tell 78\/200\)/);
});

test("1m source projection gives identical 6003 VWAP on 1m and 5m (closes 6003 vs 6010)", () => {
  const open = sessionOpenOf(at);
  const mini1m = [6000, 6000, 6000, 6000, 6015].map((p, i) => ({
    time: open + i * 60_000, open: p, low: p, high: p, close: p, volume: 10,
  }));
  const bar5m = [{ time: open, open: 6000, low: 6000, high: 6015, close: 6015, volume: 50 }];
  const v1 = computeIndicators([], mini1m, { vwap: true }, true, "1m").vwap?.at(-1);
  const v5 = computeIndicators([], bar5m, { vwap: true }, true, "5m", { source1m: mini1m, requireFullSessionVwap: true }).vwap?.at(-1);
  assert.equal(v1, 6003);
  assert.equal(v5, 6003);
});

test("selectWarmup marks VWAP incomplete when session open is missing", () => {
  const open = sessionOpenOf(at);
  const firstVisible = open + 60 * 60_000;
  const incomplete = selectWarmup([{ time: open + 30 * 60_000, open: 6000, high: 6000, low: 6000, close: 6000, volume: 10 }], firstVisible, { emaBars: 0, vwap: true });
  assert.equal(incomplete.complete, false);
  const complete = selectWarmup([{ time: open, open: 6000, high: 6000, low: 6000, close: 6000, volume: 10 }], firstVisible, { emaBars: 0, vwap: true });
  assert.equal(complete.complete, true);
});
