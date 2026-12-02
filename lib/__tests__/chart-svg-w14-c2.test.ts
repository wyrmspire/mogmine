// MM-W14 lane C2: trade grammar in the SVG renderer (stepped stop path, partial exits), truth styling (docs/35 §5),
// Practice sealing and Shield over the grammar, and the off-scale annotation framing hint.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument, ChartPositionInput, TruthClass } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { sealDocument, shieldDocument } from "../chart-svg/seal.ts";
import { buildTelemetry, emptyReport } from "../chart-svg/telemetry.ts";
import { tradeToPosition } from "../chart-svg/trade.ts";
import type { Candle, TradeRecord } from "../trades.ts";

const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420 };

function doc(layers: Record<string, unknown>, extra: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, ...extra, layers });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

/** A document built the way the server builds one (a stored trade's position is stamped verified after parsing). */
function serverDoc(position: ChartPositionInput): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, layers: {} });
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.value, layers: { ...parsed.value.layers, positions: [position] } };
}

// ---- document: grammar parses -------------------------------------------------------------------------------------------

test("document: stop moves and partial exits parse, sort, and validate", () => {
  const d = doc({ positions: [{
    side: "long", entry: 5999, entry_at: "2026-11-23T15:00:00Z",
    stop_moves: [{ price: 6000, at: "2026-11-23T15:25:00Z" }, { price: 5998, at: "2026-11-23T15:10:00Z" }],
    partial_exits: [{ price: 6003, at: "2026-11-23T15:20:00Z", qty: 2 }],
  }] });
  const p = d.layers.positions![0];
  assert.deepEqual(p.stop_moves!.map((m) => m.price), [5998, 6000], "moves are sorted by time");
  assert.deepEqual(p.partial_exits, [{ price: 6003, at: "2026-11-23T15:20:00.000Z", qty: 2 }]);

  const bad = (patch: Record<string, unknown>) => parseChartDocument({ ...BASE, layers: { positions: [{ side: "long", entry: 5999, entry_at: "2026-11-23T15:00:00Z", ...patch }] } }).ok;
  assert.equal(bad({ stop_moves: [{ price: -1, at: "2026-11-23T15:10:00Z" }] }), false);
  assert.equal(bad({ stop_moves: [{ price: 6000, at: "15:10" }] }), false);
  assert.equal(bad({ stop_moves: Array(25).fill({ price: 6000, at: "2026-11-23T15:10:00Z" }) }), false, "grammar is capped");
  assert.equal(bad({ partial_exits: [{ price: 6003, at: "2026-11-23T15:20:00Z", qty: 0 }] }), false);
  assert.equal(bad({ partial_exits: [{ price: 6003, at: "2026-11-23T15:20:00Z", qty: 1.5 }] }), false);
  assert.equal(bad({ stop_moves: [{ price: 6000, at: "2026-11-23T15:10:00Z" }], truth: "verified" }), false, "verified stays server-only with grammar attached");
});

// ---- trade: grammar comes from the record -------------------------------------------------------------------------------

const TRADE = {
  id: "t9", symbol: "MES", direction: "LONG", entry_time: "2026-11-23T15:00:00.000Z", exit_time: "2026-11-23T15:40:00.000Z",
  entry_price: 5999, exit_price: 6006, stop_loss_price: 6000, initial_stop_price: 5995, planned_target_price: 6008, quantity: 4,
  stop_moves: [
    { price: 5990, time: "2026-11-23T14:55:00.000Z" }, // before entry: not this trade's path
    { price: 5998, time: "2026-11-23T15:10:00.000Z" },
    { price: 6000, time: "2026-11-23T15:25:00.000Z" },
    { price: 6001, time: "2026-11-23T15:45:00.000Z" }, // after the exit: not this trade's path
  ],
  partial_exits: [
    { time: "2026-11-23T15:20:00.000Z", price: 6003, qty: 2 },
    { time: "2026-11-23T15:50:00.000Z", price: 6007, qty: 1 }, // after the exit
  ],
} as unknown as TradeRecord;

test("trade: the stored trade's grammar rides along, stamped verified, clipped to the trade's life", () => {
  const p = tradeToPosition(TRADE);
  assert.equal(p.truth, "verified");
  assert.equal(p.stop, 5995, "the position stop stays the frozen first stop (R basis)");
  assert.deepEqual(p.stop_moves!.map((m) => m.price), [5998, 6000]);
  assert.deepEqual(p.partial_exits, [{ price: 6003, at: "2026-11-23T15:20:00.000Z", qty: 2 }]);
});

// ---- render: grammar is drawn -------------------------------------------------------------------------------------------

test("render: the stepped stop path and partial exits are drawn", () => {
  const svg = renderChartSvg(serverDoc(tradeToPosition(TRADE)), BARS);
  assert.match(svg, /class="stop-path"/);
  assert.equal(svg.split('class="stop-move"').length - 1, 2, "one dot per stated move");
  assert.match(svg, /class="partial-exit"/);
  assert.match(svg, /PART 6003\.00 ×2/);
  assert.match(svg, />6000\.00</, "the final stop segment is labelled with its price");
  // Without grammar nothing new appears (the W13 goldens pin the plain rendering byte for byte).
  const plain = renderChartSvg(doc({ positions: [{ side: "long", entry: 5999, stop: 5995, entry_at: "2026-11-23T15:00:00Z" }] }), BARS);
  assert.doesNotMatch(plain, /stop-path|partial-exit/);
});

// ---- truth styling ------------------------------------------------------------------------------------------------------

test("truth: levels draw dashed, dotted-and-tagged, or muted by class (owner's grammar: level rays are dashed)", () => {
  const levelDoc = (truth?: TruthClass): ChartDocument => {
    const parsed = parseChartDocument({ ...BASE, layers: {} });
    if (!parsed.ok) throw new Error(parsed.error);
    return { ...parsed.value, layers: { levels: [{ price: 5999, label: "PDH", role: "resistance", ...(truth ? { truth } : {}) }] } };
  };
  const verified = renderChartSvg(levelDoc("verified"), BARS);
  // Owner's grammar refinement (2026-12-02) overrides the docs/35 solid ray FOR LEVELS ONLY: verified
  // and plan level rays both dash. Position lines below keep the truth styling untouched.
  assert.match(verified, /stroke-dasharray="7 4"/, "a verified level is dashed (owner's grammar, 2026-12-02)");
  const plan = renderChartSvg(doc({ levels: [{ price: 5999, label: "PDH", role: "resistance", truth: "plan" }] }), BARS);
  assert.match(plan, /stroke-dasharray="7 4"/);
  const hyp = renderChartSvg(doc({ levels: [{ price: 5999, label: "PDH", role: "resistance", truth: "hypothetical" }] }), BARS);
  assert.match(hyp, /stroke-dasharray="2 3"/);
  assert.match(hyp, /PDH · HYP/, "a hypothetical is tagged");
  const note = renderChartSvg(doc({ levels: [{ price: 5999, label: "PDH", role: "resistance", truth: "annotation" }] }), BARS);
  assert.match(note, /✎ PDH/, "an annotation carries the agent marker");
});

test("truth: positions restyle by class, and annotations carry the marker", () => {
  const hyp = renderChartSvg(doc({ positions: [{ side: "long", entry: 5999, entry_at: "2026-11-23T15:00:00Z", truth: "hypothetical" }] }), BARS);
  assert.match(hyp, /stroke-dasharray="2 3"/);
  assert.match(hyp, /LONG 5999\.00 · HYP/);
  const plan = renderChartSvg(doc({ positions: [{ side: "long", entry: 5999, entry_at: "2026-11-23T15:00:00Z", truth: "plan" }] }), BARS);
  assert.match(plan, /stroke-dasharray="7 4"/);
  const note = renderChartSvg(doc({ annotations: [{ at: "2026-11-23T15:20:00Z", price: 6001, text: "sweep", truth: "annotation" }] }), BARS);
  assert.match(note, /✎ sweep/);
  const plain = renderChartSvg(doc({ annotations: [{ at: "2026-11-23T15:20:00Z", price: 6001, text: "sweep" }] }), BARS);
  assert.doesNotMatch(plain, /✎/, "no truth, no marker: the old rendering stands");
});

// ---- seal and shield over grammar ---------------------------------------------------------------------------------------

test("seal: stop moves and partial exits after the cursor are cut", () => {
  const d = doc({ positions: [{
    side: "long", entry: 5999, entry_at: "2026-11-23T14:40:00Z", exit: 6006, exit_at: "2026-11-23T15:30:00Z",
    stop_moves: [{ price: 5998, at: "2026-11-23T14:50:00Z" }, { price: 6000, at: "2026-11-23T15:20:00Z" }],
    partial_exits: [{ price: 6003, at: "2026-11-23T15:10:00Z", qty: 1 }],
  }] });
  const sealed = sealDocument(d, BARS, Date.parse("2026-11-23T15:00:00Z"));
  assert.ok(sealed.ok);
  const p = sealed.doc.layers.positions![0];
  assert.deepEqual(p.stop_moves!.map((m) => m.price), [5998], "only the move known at the cursor survives");
  assert.equal(p.partial_exits, undefined, "the partial fill is hindsight at the cursor and goes");
});

test("shield: partial-exit quantities are stripped so size never renders", () => {
  const d = doc({ positions: [{
    side: "long", entry: 5999, entry_at: "2026-11-23T15:00:00Z",
    partial_exits: [{ price: 6003, at: "2026-11-23T15:20:00Z", qty: 3 }],
  }] }, { shield: true });
  const shielded = shieldDocument(d);
  assert.equal(shielded.layers.positions![0].partial_exits![0].qty, undefined);
  assert.doesNotMatch(renderChartSvg(shielded, BARS), /×3/);
  assert.match(renderChartSvg(d, BARS), /PART 6003\.00 ×3/, "unshielded, the size is part of the grammar");
});

// ---- framing hint: off-scale annotations --------------------------------------------------------------------------------

test("framing: an off-scale annotation becomes an edge marker and is reported, never silently dropped", () => {
  const d = doc({ annotations: [
    { at: "2026-11-23T15:20:00Z", price: 6500, text: "weekly high" },
    { at: "2026-11-23T15:25:00Z", price: 5400, text: "gap below" },
    { at: "2026-11-23T15:30:00Z", price: 6001, text: "in range" },
  ] });
  const report = emptyReport();
  const svg = renderChartSvg(d, BARS, { report });
  assert.match(svg, /class="off-scale-note above"/);
  assert.match(svg, /class="off-scale-note below"/);
  assert.match(svg, /weekly high 6500\.00/);
  assert.equal(report.offScaleNotes.length, 2);
  const telemetry = buildTelemetry(report);
  assert.deepEqual(telemetry.off_scale_annotations.map((o) => o.direction), ["above", "below"]);
});
