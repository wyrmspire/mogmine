// W18: cross-layer collision layout. Until now each chart layer solved only its own overlaps —
// annotation plates stepped aside from position zones but could print over STOP / TARGET / EXIT
// labels, level names and each other, and level names could print over each other and over
// position labels. These tests pin the shared layout pass: position truth labels are fixed,
// level names stack and yield, annotation plates resolve against all of it or drop.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { annotationsLayer, positionLabelRects } from "../chart-svg/layers.ts";
import type { LayerCtx } from "../chart-svg/layers.ts";
import { boxesOverlap, placeNameLabels } from "../chart-svg/layout.ts";
import { themeFor } from "../chart-svg/theme.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { Candle } from "../trades.ts";

const MIN5 = 300_000;
const START = Date.parse("2026-11-23T14:30:00Z");

function flat(count: number, price = 6000): Candle[] {
  return Array.from({ length: count }, (_, i) => ({ time: START + i * MIN5, open: price, high: price, low: price, close: price, volume: 100 }));
}

const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420 };
function doc(layers: Record<string, unknown>, extra: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, ...extra, layers: { candles: true, ...layers } });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

interface Rect { x0: number; x1: number; yTop: number; yBot: number }
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.yTop < b.yBot && b.yTop < a.yBot;

function plates(svg: string): Rect[] {
  return [...svg.matchAll(/class="note-plate" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => ({ x0: +m[1], yTop: +m[2], x1: +m[1] + +m[3], yBot: +m[2] + +m[4] }));
}

/** The box of an end-anchored 8 px text element, using the layout pass's own estimator. */
function textRect(svg: string, pattern: RegExp): Rect | null {
  const m = svg.match(pattern);
  if (!m) return null;
  const [, x, y, text] = m;
  return { x0: +x - text.length * 4.8, x1: +x, yTop: +y - 8, yBot: +y + 3 };
}

// ---- the layout primitives --------------------------------------------------------------------------------

test("layout: boxesOverlap treats touching edges as clear", () => {
  const a = { x0: 0, x1: 10, yTop: 0, yBot: 10 };
  assert.equal(boxesOverlap(a, { x0: 10, x1: 20, yTop: 0, yBot: 10 }), false);
  assert.equal(boxesOverlap(a, { x0: 0, x1: 10, yTop: 10, yBot: 20 }), false);
  assert.equal(boxesOverlap(a, { x0: 9, x1: 20, yTop: 0, yBot: 10 }), true);
});

test("layout: placeNameLabels is identity when clear, yields to a fixed box, drops when there is no room", () => {
  const item = (centre: number) => ({ centre, height: 11, x0: 100, x1: 200 });
  assert.deepEqual(placeNameLabels([item(50), item(90)], [], 0, 200), [50, 90]);
  // A fixed box over the first label's spot pushes it below the box.
  const pushed = placeNameLabels([item(50)], [{ x0: 150, x1: 250, yTop: 40, yBot: 60 }], 0, 200);
  assert.ok(pushed[0] !== null && pushed[0] - 5.5 >= 60, "label lands below the fixed box");
  // A fixed box spanning the whole pane leaves no spot: the label drops instead of printing over it.
  assert.deepEqual(placeNameLabels([item(50)], [{ x0: 150, x1: 250, yTop: 0, yBot: 200 }], 0, 200), [null]);
  // A fixed box whose x-range misses the label's does not block it.
  assert.deepEqual(placeNameLabels([item(50)], [{ x0: 300, x1: 400, yTop: 40, yBot: 60 }], 0, 200), [50]);
});

// ---- position label boxes ---------------------------------------------------------------------------------

test("layout: positionLabelRects mirrors the STOP / TARGET / EXIT geometry", () => {
  const xAt = (ms: number) => 100 + (ms - START) / MIN5 * 20;
  const y = (p: number) => (6010 - p) * 10;
  const rects = positionLabelRects(xAt, y, 700, [{
    entry: 6000, stop: 5995, target: 6006, exit: 6003, side: "long",
    entry_at: new Date(START).toISOString(), exit_at: new Date(START + 8 * MIN5).toISOString(),
  }], "MES");
  // STOP (below entry: baseline y+11), TARGET (above: baseline y-4), side label, EXIT.
  assert.equal(rects.length, 4);
  const stop = rects[0];
  assert.equal(stop.x1, 256); // x0 + w - 4 with x0=100, w=160
  assert.equal(stop.yTop, (6010 - 5995) * 10 + 11 - 8);
  const exit = rects[3];
  assert.equal(exit.x1, 100 + 160 - 10);
  assert.equal(exit.yTop, (6010 - 6003) * 10 + 3 - 8);
});

// ---- annotations against everything -----------------------------------------------------------------------

test("w18: two notes on one anchor stack instead of overlapping", () => {
  const at = new Date(START + 10 * MIN5).toISOString();
  const svg = renderChartSvg(doc({
    annotations: [
      { at, price: 6000, text: "First note here" },
      { at, price: 6000, text: "Second note here" },
    ],
  }), flat(20));
  const ps = plates(svg);
  assert.equal(ps.length, 2, "both notes draw");
  assert.equal(overlaps(ps[0], ps[1]), false, "plates do not overlap");
  assert.match(svg, /class="note-leader"/, "the displaced note keeps a leader line");
});

test("w18: a note in the clear keeps its default spot and needs no leader", () => {
  const at = new Date(START + 10 * MIN5).toISOString();
  const svg = renderChartSvg(doc({ annotations: [{ at, price: 6000, text: "Clear note" }] }), flat(20));
  const group = svg.match(/<g class="note">([\s\S]*?)<\/g>/)![1];
  const dot = group.match(/<circle cx="([\d.]+)" cy="([\d.]+)"/)!;
  const ps = plates(svg);
  assert.equal(ps.length, 1);
  assert.equal(ps[0].x0, +dot[1] + 7);
  assert.equal(ps[0].yTop, +dot[2] - 23);
  assert.doesNotMatch(svg, /note-leader/);
});

test("w18: the golden fixture's note no longer sits on the EXIT label", () => {
  // This exact document is the repo's golden fixture; before W18 its plate's default spot
  // covered the bottom of the EXIT text. The plate must move, the EXIT label must not.
  const bars = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
  const svg = renderChartSvg(doc({
    volume: "pane", vwap: true, ema: [5, 9],
    levels: [{ price: 6004, label: "PDH", role: "resistance" }, { price: 6004, label: "ADR High", role: "adr" }, { price: 5996, label: "PDL", role: "support" }],
    shelves: [{ low: 5998, high: 6001, label: "Shelf A", constituents: ["VPOC", "Gap fill"] }],
    positions: [{ entry: 5999, stop: 5995, target: 6006, exit: 6003, side: "long", entry_at: "2026-11-23T15:00:00Z", exit_at: "2026-11-23T15:40:00Z" }],
    annotations: [{ at: "2026-11-23T15:20:00Z", price: 6001, text: "Stop hunt <here> & back" }],
  }, { title: "Golden: 20 bars, every layer" }), bars);
  const exit = textRect(svg, /<text x="([\d.]+)" y="([\d.]+)"[^>]*>(EXIT [^<]+)<\/text>/);
  assert.ok(exit, "EXIT label drawn");
  const ps = plates(svg);
  assert.equal(ps.length, 1, "the note still draws");
  assert.equal(overlaps(ps[0], exit), false, "plate clears the EXIT label");
  assert.match(svg, /class="note-leader"/, "the moved note keeps its leader line");
});

test("w18: a note with no clear spot drops whole and is reported, never clamped over a label", () => {
  const t = themeFor("dark");
  const ctx: LayerCtx = {
    t, symbol: "MES", left: 0, right: 200, top: 0, bottom: 60, gutter: 64,
    y: (p) => 6000 - p + 30, xAt: () => 10,
    // A fixed box spanning the whole pane: every candidate spot lands on it.
    obstacles: [{ x0: 0, x1: 200, yTop: 0, yBot: 60 }],
  };
  const at = new Date(START).toISOString();
  const { svg, dropped } = annotationsLayer(ctx, [{ at, price: 6000, text: "No room" }]);
  assert.equal(svg, "", "nothing draws");
  assert.deepEqual(dropped, [{ label: "No room", reason: "overlap" }]);
});

test("w18: notes exhaust the spots in order — later notes drop first", () => {
  const t = themeFor("dark");
  const ctx: LayerCtx = {
    t, symbol: "MES", left: 0, right: 200, top: 0, bottom: 60, gutter: 64,
    y: (p) => 6000 - p + 30, xAt: () => 10,
  };
  const at = new Date(START).toISOString();
  const notes = ["One", "Two", "Three"].map((text) => ({ at, price: 6000, text }));
  const { svg, dropped } = annotationsLayer(ctx, notes);
  const drawn = plates(svg);
  assert.ok(drawn.length >= 1, "the first note draws");
  assert.ok(dropped.length >= 1, "the crowded-out notes drop");
  assert.equal(dropped[0].label, "Three", "the lowest-priority (latest) note drops first");
  for (let i = 0; i < drawn.length; i += 1) for (let j = i + 1; j < drawn.length; j += 1) {
    assert.equal(overlaps(drawn[i], drawn[j]), false, "drawn plates never overlap");
  }
});

// ---- level names against each other and position labels -----------------------------------------------------

test("w18: level names a tick apart stack instead of printing over each other", () => {
  const bars = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
  const svg = renderChartSvg(doc({
    levels: [
      { price: 6004, label: "PDH", role: "resistance" },
      { price: 6003.75, label: "ADR High", role: "adr" },
    ],
  }), bars);
  const names = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" text-anchor="end" font-size="8"[^>]*>(PDH|ADR High)<\/text>/g)];
  assert.equal(names.length, 2, "both names draw");
  assert.ok(Math.abs(+names[0][2] - +names[1][2]) >= 10, "name baselines are separated");
});

test("w18: a level name yields to the STOP label at the same price", () => {
  const bars = flat(40);
  const svg = renderChartSvg(doc({
    levels: [{ price: 6004, label: "ONH", role: "resistance" }],
    positions: [{ entry: 6000, stop: 6004, side: "short", entry_at: new Date(START + 5 * MIN5).toISOString() }],
  }, { to: "2026-11-23T17:50:00Z" }), bars);
  const stop = textRect(svg, /<text x="([\d.]+)" y="([\d.]+)"[^>]*>(STOP [^<]+)<\/text>/);
  assert.ok(stop, "STOP label drawn");
  const name = textRect(svg, /<text x="([\d.]+)" y="([\d.]+)" text-anchor="end" font-size="8"[^>]*>(ONH)<\/text>/);
  if (name) assert.equal(overlaps(name, stop), false, "the name moved clear of the STOP label");
});

test("w18: an exit at the stop price does not print EXIT over STOP", () => {
  // Trade B's own shape: the exit IS the stop-out, so both labels anchor at the same price
  // at the right edge. Before W18 their boxes overlapped by construction.
  const svg = renderChartSvg(doc({
    positions: [{
      entry: 6000, stop: 6004, exit: 6004, side: "short",
      entry_at: new Date(START + 5 * MIN5).toISOString(), exit_at: new Date(START + 15 * MIN5).toISOString(),
    }],
  }), flat(20));
  const stop = textRect(svg, /<text x="([\d.]+)" y="([\d.]+)"[^>]*>(STOP [^<]+)<\/text>/);
  const exit = textRect(svg, /<text x="([\d.]+)" y="([\d.]+)"[^>]*>(EXIT [^<]+)<\/text>/);
  assert.ok(stop && exit, "both labels draw");
  assert.equal(overlaps(stop, exit), false, "EXIT yields below STOP");
});

test("w18: telemetry counts a displaced level name as a collision", () => {
  const bars = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
  const report = emptyReport();
  renderChartSvg(doc({
    levels: [
      { price: 6004, label: "PDH", role: "resistance" },
      { price: 6003.75, label: "ADR High", role: "adr" },
    ],
  }), bars, { report });
  assert.ok(report.collisions >= 1, "the stacked name is counted");
});
