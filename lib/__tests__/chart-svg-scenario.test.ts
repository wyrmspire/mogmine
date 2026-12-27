// docs/42 Scenario route prep: forming-bar hollow, known-at level origin, weekly VWAP
// distinction, decision marker, drag-handle contract. All opt-in: absent fields render as before.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import { rasterizeChartSvg } from "../chart-svg/rasterize.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { keyedLevelsFromPayload, levelsFromPayload } from "../chart-svg/resolve.ts";
import { clusterShelves } from "../chart-svg/cluster.ts";
import { applyDrag, buildHandles, geometryReadout, hitTest, nudge, priceForY, snapToTick, yForPrice } from "../chart-svg/drag-handles.ts";
import type { Candle } from "../trades.ts";

const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420, layers: { candles: true } };
function doc(extra: Record<string, unknown> = {}, layers: Record<string, unknown> = {}) {
  const p = parseChartDocument({ ...BASE, ...extra, layers: { ...BASE.layers, ...layers } });
  if (!p.ok) throw new Error(p.error);
  return p.value;
}

test("forming bar: validator bounds elapsed inside the bar length", () => {
  assert.equal(parseChartDocument({ ...BASE, forming_bar_elapsed_minutes: 3 }).ok, true);
  assert.equal(parseChartDocument({ ...BASE, forming_bar_elapsed_minutes: 5 }).ok, false, "a full 5m bar is closed, not forming");
  assert.equal(parseChartDocument({ ...BASE, forming_bar_elapsed_minutes: 0 }).ok, false);
  assert.equal(parseChartDocument({ ...BASE, timeframe: "15m", forming_bar_elapsed_minutes: 7 }).ok, true);
});

test("forming bar: last candle + volume hollow/dashed and named in header; closed render unchanged", () => {
  const svg = renderChartSvg(doc({ forming_bar_elapsed_minutes: 3 }, { volume: "pane" }), BARS);
  assert.match(svg, /class="forming-bar" data-elapsed-minutes="3"[^>]*fill="none"[^>]*stroke-dasharray="3 2"/);
  assert.match(svg, /class="forming-volume"/);
  assert.match(svg, /forming 3m\/5m/);
  assert.equal((svg.match(/forming-bar/g) ?? []).length, 1, "only the last bar");
  const closed = renderChartSvg(doc({}, { volume: "pane" }), BARS);
  assert.doesNotMatch(closed, /forming/);
});

test("decision_at: must lie in the window; marker drawn once", () => {
  assert.equal(parseChartDocument({ ...BASE, decision_at: "2026-11-23T14:29:00Z" }).ok, false);
  assert.equal(parseChartDocument({ ...BASE, decision_at: BASE.to }).ok, false);
  const svg = renderChartSvg(doc({ decision_at: "2026-11-23T15:30:00Z" }), BARS);
  assert.match(svg, /class="decision-marker" data-decision-at="2026-11-23T15:30:00\.000Z"/);
  assert.doesNotMatch(renderChartSvg(doc(), BARS), /decision-marker/);
});

test("known_at: sets ray origin, refuses drawing before knowable, origin dot rendered", () => {
  const lv = { price: 6004, label: "ONH", role: "resistance", known_at: "2026-11-23T15:00:00Z" };
  const p = parseChartDocument({ ...BASE, layers: { levels: [lv] } });
  assert.ok(p.ok);
  assert.deepEqual(p.value.layers.levels?.[0], { ...lv, known_at: "2026-11-23T15:00:00.000Z", from: "2026-11-23T15:00:00.000Z" });
  assert.equal(parseChartDocument({ ...BASE, layers: { levels: [{ ...lv, from: "2026-11-23T14:45:00Z" }] } }).ok, false, "from before known_at is a causal lie");
  assert.equal(parseChartDocument({ ...BASE, layers: { levels: [{ ...lv, from: "2026-11-23T15:15:00Z" }] } }).ok, true, "later from is fine");
  const svg = renderChartSvg(doc({}, { levels: [lv] }), BARS);
  assert.match(svg, /class="level-origin" data-known-at="2026-11-23T15:00:00\.000Z"/);
  const before = renderChartSvg(doc({}, { levels: [{ ...lv, known_at: "2026-11-23T13:00:00Z" }] }), BARS);
  assert.doesNotMatch(before, /level-origin/, "origin before the window claims no dot");
});

test("known_at: canonical { key } carries it through resolution", () => {
  const p = parseChartDocument({ ...BASE, layers: { levels: [{ key: "onh", known_at: "2026-11-23T15:00:00Z" }] } });
  assert.ok(p.ok);
  assert.equal(p.value.level_keys?.[0].known_at, "2026-11-23T15:00:00.000Z");
  const payload = { computed: [{ key: "onh", label: "ONH", value: 6004 }], withheld: [] } as never;
  const resolved = levelsFromPayload(p.value.level_keys!, payload, 6000);
  assert.ok(resolved.ok);
  assert.equal(resolved.levels[0].known_at, "2026-11-23T15:00:00.000Z");
  assert.equal(resolved.levels[0].from, "2026-11-23T15:00:00.000Z");
});

test("weekly VWAP: dashed hairline + wVWAP label, distinct from session VWAP", () => {
  const svg = renderChartSvg(doc({}, { vwap: true, weekly_vwap: true }), BARS);
  assert.match(svg, /class="weekly-vwap"[^>]*stroke-width="1" stroke-dasharray="6 3"/);
  assert.match(svg, /class="weekly-vwap-label"[^>]*>wVWAP~</);
  // Standard: weekly VWAP is three dotted lines - the +/-1 SD bands ride along, lighter.
  assert.match(svg, /class="weekly-vwap-band"[^>]*stroke-dasharray="6 3" stroke-opacity="0.4" data-band="upper1"/);
  assert.match(svg, /class="weekly-vwap-band"[^>]*stroke-dasharray="6 3" stroke-opacity="0.4" data-band="lower1"/);
  assert.match(svg, /class="vwap"[^>]*stroke-width="1\.5"/);
});

test("averages far off the scale: the picture still rasterizes, with one crop around the plot", async () => {
  // A quiet window after a big move: the week's average sits hundreds of points above the scale.
  const first = Date.parse(BASE.from);
  const warmup = Array.from({ length: 12 }, (_, i) => ({ ...BARS[0], time: first - (12 - i) * 300_000, open: 7000, high: 7001, low: 6999, close: 7000, volume: 1_000_000 }));
  const svg = renderChartSvg(doc({}, { weekly_vwap: true, levels: [{ price: BARS[0].close, label: "Settlement", role: "neutral" }] }), BARS, { warmup });
  const plot = svg.slice(svg.indexOf('<g class="plot"'), svg.indexOf('<g class="levels"'));
  assert.match(plot, /class="weekly-vwap"[\s\S]*class="level-lines"/);
  assert.equal(plot.match(/clip-path=/g)?.length, 1, "a crop nested in the plot crop makes the rasterizer panic");
  assert.ok((await rasterizeChartSvg(svg)).length > 1000);
});

test("drag handles: scale round-trip, tick snap, hit test, crossed geometry reported not clamped", () => {
  const scale = { top: 26, bottom: 398, priceHigh: 6010, priceLow: 5990 };
  assert.ok(Math.abs(priceForY(scale, yForPrice(scale, 6003.25)) - 6003.25) < 1e-9);
  assert.equal(snapToTick(6003.13, 0.25), 6003.25);
  assert.equal(snapToTick(6003.12, 0.25), 6003);
  const g = { side: "long" as const, entry: 6000, stop: 5995, target: 6010 };
  const handles = buildHandles(g, scale);
  assert.deepEqual(handles.map((h) => h.kind), ["entry", "stop", "target"]);
  assert.equal(hitTest(handles, handles[1].y + 4), "stop");
  assert.equal(hitTest(handles, handles[1].y + 40), null);
  const crossed = applyDrag(g, "stop", 6002.1, 0.25);
  assert.equal(crossed.geometry.stop, 6002, "user number kept (snapped), never clamped to entry");
  assert.deepEqual(crossed.issues, ["stop_not_beyond_entry"]);
  assert.deepEqual(applyDrag(g, "target", 6000, 0.25).issues, ["target_equals_entry"]);
  assert.equal(nudge(g, "entry", 2, 0.25).geometry.entry, 6000.5);
  assert.deepEqual(geometryReadout(g, 0.25), { riskPoints: 5, rewardPoints: 10, riskTicks: 20, rewardTicks: 40, rMultiple: 2 });
  assert.deepEqual(buildHandles({ side: "short" }, scale), [], "no-trade carries no handles");
});

test("known_at: server stamp overrides caller claim; drawing before it is refused", () => {
  const payload = { computed: [{ key: "onh", label: "ONH", value: 6004, known_at: "2026-11-23T15:00:00.000Z" }], withheld: [] } as never;
  const lied = levelsFromPayload([{ key: "onh", known_at: "2026-11-23T13:00:00.000Z" }], payload, 6000);
  assert.ok(lied.ok);
  assert.equal(lied.levels[0].known_at, "2026-11-23T15:00:00.000Z", "engine origin wins");
  assert.equal(lied.levels[0].from, "2026-11-23T15:00:00.000Z");
  const early = levelsFromPayload([{ key: "onh", from: "2026-11-23T14:00:00.000Z" }], payload, 6000);
  assert.equal(early.ok, false, "from before server known_at refused");
  const keyed = keyedLevelsFromPayload(["onh"], payload, 6000);
  assert.ok(keyed.ok);
  assert.equal(keyed.levels[0].known_at, "2026-11-23T15:00:00.000Z", "cluster path carries origin too");
});

test("clustered shelf: joint extent starts at latest member origin, ends at earliest end", () => {
  const out = clusterShelves([
    { key: "onh", label: "ONH", price: 6004, role: "resistance", known_at: "2026-11-23T15:00:00.000Z", from: "2026-11-23T15:00:00.000Z" },
    { key: "adr_inner_high", label: "ADR inner high", price: 6002, role: "adr", known_at: "2026-11-23T14:00:00.000Z", from: "2026-11-23T14:00:00.000Z", to: "2026-11-23T16:00:00.000Z" },
  ], { center: 6000 });
  assert.equal(out.shelves.length, 1);
  assert.equal(out.shelves[0].known_at, "2026-11-23T15:00:00.000Z");
  assert.equal(out.shelves[0].from, "2026-11-23T15:00:00.000Z");
  assert.equal(out.shelves[0].to, "2026-11-23T16:00:00.000Z");
  const disjoint = clusterShelves([
    { key: "a", label: "A", price: 6004, role: "resistance", from: "2026-11-23T15:00:00.000Z" },
    { key: "b", label: "B", price: 6002, role: "support", to: "2026-11-23T14:00:00.000Z" },
  ], { center: 6000 });
  assert.equal(disjoint.shelves.length, 0, "never-coexisting members do not merge");
  assert.equal(disjoint.lines.length, 2);
});

test("phone width: header subtitle compacts instead of overflowing the header", () => {
  const narrow = renderChartSvg(doc({ width: 390, forming_bar_elapsed_minutes: 3 }, { standard: false, vwap: true, vwap_bands: true }), BARS);
  assert.match(narrow, /MES · 5m · \d{2}:\d{2}–\d{2}:\d{2} CT · forming 3m\/5m/);
  assert.doesNotMatch(narrow, /bars · forming/, "bar count + repeated date dropped at phone width");
  const wide = renderChartSvg(doc({ forming_bar_elapsed_minutes: 3 }, { standard: false, vwap: true }), BARS);
  assert.match(wide, /20 bars · forming 3m\/5m/, "wide cards keep the full subtitle");
});
