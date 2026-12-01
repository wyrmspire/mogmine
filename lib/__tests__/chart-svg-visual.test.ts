// Visual-logic pass (owner review of a production PNG, 2026-12-01): candle bodies fill the plot at any bar
// count, a stored trade's target draws its TARGET zone, and annotation text rides on an opaque plate that
// steps aside from the position zones instead of sitting under their hatching.
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { candleBodyWidth } from "../chart-svg/geometry.ts";
import { shieldDocument } from "../chart-svg/seal.ts";
import { tradeTarget, tradeToPosition } from "../chart-svg/trade.ts";
import { CHART_TOKENS } from "../chart-paint.ts";
import type { Candle, TradeRecord } from "../trades.ts";

const MIN5 = 300_000;

/** A seeded walk, so fixtures are reproducible without Math.random. */
function walk(count: number, start: number): Candle[] {
  let s = 7;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  let px = 6000;
  return Array.from({ length: count }, (_, i) => {
    const open = px;
    const close = Math.round((open + (rnd() - 0.48) * 6) * 4) / 4;
    const high = Math.max(open, close) + Math.round(rnd() * 8) / 4;
    const low = Math.min(open, close) - Math.round(rnd() * 8) / 4;
    px = close;
    return { time: start + i * MIN5, open, high, low, close, volume: 800 + Math.round(rnd() * 1200) };
  });
}

const REF_START = Date.parse("2026-11-24T14:30:00Z");

/** The reference morning: a push to 7244 that fails, then a drift down through the 7218 entry to the 7163 shelf. */
function refBars(): Candle[] {
  const closes = [7238, 7242, 7244, 7240, 7232, 7226, 7221, 7218, 7212, 7204, 7196, 7188, 7180, 7174, 7170, 7166, 7165, 7167];
  let prev = 7235;
  return closes.map((close, i) => {
    const open = prev;
    prev = close;
    return { time: REF_START + i * MIN5, open, high: Math.max(open, close) + 1.5, low: Math.min(open, close) - 1.5, close, volume: 1000 + i * 25 };
  });
}

/** The reference trade as stored (trade-20261124-a): the target rides as `target_price`; the planned target is null. */
const REF_TRADE_RAW = {
  id: "trade-20261124-a", symbol: "MES", direction: "SHORT",
  entry_time: "2026-11-24T15:05:00.000Z", exit_time: "2026-11-24T15:44:00.000Z",
  entry_price: 7218, exit_price: 7165, stop_loss_price: 7241.5, initial_stop_price: 7241.5,
  planned_target_price: null, target_price: 7163, quantity: 3,
};
const REF_TRADE = REF_TRADE_RAW as unknown as TradeRecord;

const REF_BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-24T14:30:00Z", to: "2026-11-24T16:00:00Z", width: 960, height: 560 };

function doc(layers: Record<string, unknown>, extra: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...REF_BASE, ...extra, layers: { candles: true, ...layers } });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

/** A document built the way the server builds one (a stored trade's position is stamped verified after parsing). */
function serverDoc(layers: ChartDocument["layers"]): ChartDocument {
  const parsed = parseChartDocument({ ...REF_BASE, layers: {} });
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.value, layers };
}

function firstBodyWidth(svg: string): number {
  const m = svg.match(/<g class="candles">[\s\S]*?<rect x="[^"]+" y="[^"]+" width="([\d.]+)"/);
  assert.ok(m, "a candle body was drawn");
  return Number(m[1]);
}

// ---- geometry: bars fill the plot --------------------------------------------------------------------------------------

test("geometry: body width is a fixed share of the pitch, clamped at both extremes", () => {
  assert.equal(candleBodyWidth(50), 36);
  assert.equal(candleBodyWidth(2), 1.44);
  assert.equal(candleBodyWidth(200), 48, "the cap keeps a near-empty window from making billboard candles");
  assert.equal(candleBodyWidth(5000), 48);
  assert.equal(candleBodyWidth(1), 1, "sub-pixel pitches floor at 1 px");
  assert.equal(candleBodyWidth(0), 1);
  for (const step of [2, 5, 10, 20, 40, 66, 100]) {
    assert.ok(candleBodyWidth(step) < step, `a gap remains at pitch ${step}, so bodies never touch`);
  }
  const widths = [3, 6, 12, 25, 50].map(candleBodyWidth);
  assert.deepEqual(widths, [...widths].sort((a, b) => a - b), "width grows with pitch");
});

test("render: few bars fill the plot, many bars stay narrow", () => {
  const sparse = renderChartSvg(serverDoc({ candles: true, volume: "pane" }), refBars());
  const sparseStep = (960 - 64 - 8) / 18;
  assert.ok(Math.abs(firstBodyWidth(sparse) - candleBodyWidth(sparseStep)) < 0.01);
  assert.ok(firstBodyWidth(sparse) > 30, "18 bars in 960 px draw wide bodies, not 14 px slivers");

  const denseBars = walk(300, Date.parse("2026-11-23T14:30:00Z"));
  const dense = renderChartSvg(doc({ candles: true }, { from: "2026-11-23T14:30:00Z", to: "2026-11-24T15:30:00Z" }), denseBars);
  const denseStep = (960 - 64 - 8) / 300;
  assert.ok(Math.abs(firstBodyWidth(dense) - candleBodyWidth(denseStep)) < 0.01);
  assert.ok(firstBodyWidth(dense) < denseStep, "dense bodies keep a gap");
  assert.ok(firstBodyWidth(sparse) > firstBodyWidth(dense) * 10);
});

// ---- target zone -------------------------------------------------------------------------------------------------------

test("trade: the target resolves planned first, then the record's target_price, then the first partial target", () => {
  assert.equal(tradeTarget(REF_TRADE), 7163);
  assert.equal(tradeToPosition(REF_TRADE).target, 7163);
  const planned = { ...REF_TRADE_RAW, planned_target_price: 7150 } as unknown as TradeRecord;
  assert.equal(tradeTarget(planned), 7150, "a stated planned target wins");
  const partialOnly = { ...REF_TRADE_RAW, target_price: undefined, partial_targets: [{ key: "t1", price: 7170, qty: 1 }, { key: "t2", price: 7160, qty: 2 }] } as unknown as TradeRecord;
  assert.equal(tradeTarget(partialOnly), 7170, "the primary (first) partial target stands in");
  const none = { ...REF_TRADE_RAW, target_price: undefined } as unknown as TradeRecord;
  assert.equal(tradeTarget(none), null);
});

test("render: a stored trade's target draws the TARGET zone, and Shield keeps it", () => {
  const position = tradeToPosition(REF_TRADE);
  const svg = renderChartSvg(serverDoc({ candles: true, volume: "pane", positions: [position] }), refBars());
  assert.match(svg, /TARGET 7163\.00/);
  assert.match(svg, /STOP 7241\.50/);
  assert.ok(svg.includes(`fill="${CHART_TOKENS.zone.reward}" fill-opacity="0.14"`), "the profit zone is shaded in the stop zone's visual language");

  const shielded = renderChartSvg(shieldDocument({ ...serverDoc({ candles: true, positions: [position] }), shield: true }), refBars());
  assert.match(shielded, /TARGET 7163\.00/, "a target price is not dollars or size: Shield keeps the zone");

  const viaInput = renderChartSvg(doc({ positions: [{ side: "short", entry: 7218, stop: 7241.5, target: 7163, entry_at: "2026-11-24T15:05:00Z", exit: 7165, exit_at: "2026-11-24T15:44:00Z" }] }), refBars());
  assert.match(viaInput, /TARGET 7163\.00/, "positions[] entries carrying a target draw it too");
});

test("render: Shield still strips partial-exit size next to the zones", () => {
  const d = doc({ positions: [{ side: "short", entry: 7218, stop: 7241.5, target: 7163, entry_at: "2026-11-24T15:05:00Z", exit: 7165, exit_at: "2026-11-24T15:44:00Z", partial_exits: [{ price: 7180, at: "2026-11-24T15:25:00Z", qty: 2 }] }] }, { shield: true });
  const svg = renderChartSvg(shieldDocument(d), refBars());
  assert.doesNotMatch(svg, /×2/, "size stays hidden under Shield");
  assert.match(svg, /TARGET 7163\.00/);
});

// ---- annotations: plate and collision handling --------------------------------------------------------------------------

test("render: a note anchored on the entry — inside the stop zone, over the candle — gets a plate and steps aside", () => {
  const position = tradeToPosition(REF_TRADE);
  const d = serverDoc({
    candles: true, volume: "pane", positions: [position],
    annotations: [{ at: "2026-11-24T15:05:00Z", price: 7218, text: "Short — failed push", truth: "annotation" }],
  });
  const svg = renderChartSvg(d, refBars());
  assert.match(svg, /class="note-plate"/, "the text rides on an opaque plate");
  assert.match(svg, /class="note-leader"/, "the plate stepped aside and keeps a leader line to the anchor");
  assert.equal(renderChartSvg(d, refBars()), svg, "repeat renders are byte-identical");
});

test("render: a note in the clear gets a plate at the default spot, no leader", () => {
  const bars = refBars();
  const last = bars[bars.length - 1];
  const d = serverDoc({ candles: true, annotations: [{ at: new Date(last.time).toISOString(), price: last.high, text: "Top of the drift" }] });
  const svg = renderChartSvg(d, bars);
  assert.match(svg, /class="note-plate"/);
  assert.doesNotMatch(svg, /class="note-leader"/);
});
