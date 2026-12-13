// Wave 25 F1: time-boxed levels and shelves. A drawing may carry a from/to extent bounding where it
// exists — the MOC pattern from Grok's TV rules (zones drawn for 2:00–3:55 PM CT, NOT extended
// right). No extent keeps today's behaviour exactly: the drawing spans the render window.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { levelsFromPayload } from "../chart-svg/resolve.ts";
import { barIndexAt, fx } from "../chart-svg/geometry.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { AgentLevelsPayload } from "../agent/levels.ts";
import type { Candle } from "../trades.ts";

const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420 };

// The renderer's plot geometry for BASE (render.ts: PAD_LEFT 8, GUTTER 64), so expected pixel
// positions come from the layout itself, not from the implementation under test.
const LEFT = 8;
const RIGHT = 800 - 64;
const STEP = (RIGHT - LEFT) / BARS.length;
const xAtExpected = (ms: number): number => LEFT + (barIndexAt(BARS, ms) + 0.5) * STEP;

function docWith(layers: ChartDocument["layers"]): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, layers: {} });
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.value, layers };
}

function parse(raw: unknown) {
  return parseChartDocument(raw);
}

// ---- parser: extents are carried and normalized ----------------------------------------------------------------

test("timebox parser: an explicit level carries its extent, normalized to UTC ISO", () => {
  const parsed = parse({ ...BASE, layers: { levels: [{ price: 5998, label: "MOC hi", role: "resistance", from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" }] } });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.layers.levels, [
    { price: 5998, label: "MOC hi", role: "resistance", from: "2026-11-23T15:00:00.000Z", to: "2026-11-23T15:30:00.000Z" },
  ]);
});

test("timebox parser: a canonical { key } entry carries its extent into level_keys", () => {
  const parsed = parse({
    ...BASE,
    layers: {
      levels: [
        { key: "pdh_globex", from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" },
        { key: "pdl_globex" },
        { key: "pdl_globex" },
      ],
    },
  });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.level_keys, [
    { key: "pdh_globex", from: "2026-11-23T15:00:00.000Z", to: "2026-11-23T15:30:00.000Z" },
    { key: "pdl_globex" },
  ]);
});

test("timebox parser: a shelf carries its extent; one-sided extents parse", () => {
  const parsed = parse({
    ...BASE,
    layers: {
      shelves: [{ low: 5990, high: 5995, label: "MOC", constituents: [], from: "2026-11-23T15:00:00Z" }],
      levels: [{ price: 5998, label: "late", role: "neutral", to: "2026-11-23T15:30:00Z" }],
    },
  });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.layers.shelves, [
    { low: 5990, high: 5995, label: "MOC", constituents: [], from: "2026-11-23T15:00:00.000Z" },
  ]);
  assert.deepEqual(parsed.value.layers.levels, [
    { price: 5998, label: "late", role: "neutral", to: "2026-11-23T15:30:00.000Z" },
  ]);
});

test("timebox parser: refusals — from must be before to, and both must be ISO instants", () => {
  const level = { price: 5998, label: "x", role: "neutral" };
  const shelf = { low: 5990, high: 5995, label: "x", constituents: [] };
  const cases: Array<[unknown, RegExp]> = [
    [{ ...BASE, layers: { levels: [{ ...level, from: "2026-11-23T15:30:00Z", to: "2026-11-23T15:30:00Z" }] } }, /levels\[\]\.from must be before levels\[\]\.to/],
    [{ ...BASE, layers: { levels: [{ ...level, from: "2026-11-23T16:00:00Z", to: "2026-11-23T15:30:00Z" }] } }, /levels\[\]\.from must be before levels\[\]\.to/],
    [{ ...BASE, layers: { shelves: [{ ...shelf, from: "2026-11-23T16:00:00Z", to: "2026-11-23T15:30:00Z" }] } }, /shelves\[\]\.from must be before shelves\[\]\.to/],
    [{ ...BASE, layers: { levels: [{ ...level, from: "tomorrow" }] } }, /levels\[\]\.from must be an ISO-8601 time/],
    [{ ...BASE, layers: { levels: [{ key: "pdh_globex", to: "2026-11-23 15:30" }] } }, /levels\[\]\.to must be an ISO-8601 time/],
    [{ ...BASE, layers: { shelves: [{ ...shelf, to: 42 }] } }, /shelves\[\]\.to must be an ISO-8601 time/],
  ];
  for (const [raw, pattern] of cases) {
    const parsed = parse(raw);
    assert.ok(!parsed.ok, `expected refusal for ${JSON.stringify(raw)}`);
    assert.match(parsed.error, pattern);
  }
});

// ---- resolution: the extent rides onto the canonical level -------------------------------------------------------

const PAYLOAD = {
  computed: [{ key: "pdh_globex", label: "PDH", value: 6000.5 }],
  withheld: [],
} as unknown as AgentLevelsPayload;

test("timebox resolution: levelsFromPayload carries the entry extent onto the resolved level", () => {
  const parsed = parse({ ...BASE, layers: { levels: [{ key: "pdh_globex", from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" }, { key: "pdh_globex" }] } });
  assert.ok(parsed.ok);
  const resolved = levelsFromPayload(parsed.value.level_keys!, PAYLOAD, 5995);
  assert.ok(resolved.ok);
  assert.equal(resolved.levels.length, 2);
  assert.deepEqual(
    resolved.levels.map((l) => [l.from, l.to]),
    [["2026-11-23T15:00:00.000Z", "2026-11-23T15:30:00.000Z"], [undefined, undefined]],
  );
  // Plain string keys (older callers) still resolve unbounded.
  const legacy = levelsFromPayload(["pdh_globex"], PAYLOAD, 5995);
  assert.ok(legacy.ok);
  assert.equal(legacy.levels[0].from, undefined);
});

// ---- render: geometry -------------------------------------------------------------------------------------------

function shelfRect(svg: string, label: string): { x: number; width: number } {
  const m = svg.match(new RegExp(`<g class="shelf"><title>${label}[^<]*</title><rect x="([\\d.]+)" y="[\\d.]+" width="([\\d.]+)"`));
  assert.ok(m, `shelf "${label}" is drawn`);
  return { x: Number(m[1]), width: Number(m[2]) };
}

test("timebox render: a boxed shelf starts and stops inside the window — its geometry ends at its to", () => {
  const svg = renderChartSvg(docWith({
    shelves: [
      { low: 5990, high: 5995, label: "MOC", constituents: [], from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" },
      { low: 5986, high: 5988, label: "ALLDAY", constituents: [] },
    ],
  }), BARS);
  const moc = shelfRect(svg, "MOC");
  assert.equal(moc.x, Number(fx(xAtExpected(Date.parse("2026-11-23T15:00:00Z")))), "the fill starts at its from");
  assert.equal(moc.x + moc.width, Number(fx(xAtExpected(Date.parse("2026-11-23T15:30:00Z")))), "the fill ends at its to, not at the right edge");
  const all = shelfRect(svg, "ALLDAY");
  assert.equal(all.x, LEFT, "an unbounded shelf still starts at the left edge");
  assert.equal(all.x + all.width, RIGHT, "and still extends right across the window");
});

test("timebox render: a shelf clipped by the window edge starts at the edge", () => {
  const svg = renderChartSvg(docWith({
    shelves: [{ low: 5990, high: 5995, label: "EARLY", constituents: [], from: "2026-11-23T13:00:00Z", to: "2026-11-23T15:00:00Z" }],
  }), BARS);
  const r = shelfRect(svg, "EARLY");
  assert.equal(r.x, LEFT);
  assert.equal(r.x + r.width, Number(fx(xAtExpected(Date.parse("2026-11-23T15:00:00Z")))));
});

test("timebox render: a canonical level's ray and name both stop at its to", () => {
  const parsed = parse({ ...BASE, layers: { levels: [{ key: "pdh_globex", from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" }] } });
  assert.ok(parsed.ok);
  const resolved = levelsFromPayload(parsed.value.level_keys!, PAYLOAD, 5995);
  assert.ok(resolved.ok);
  const svg = renderChartSvg(docWith({ levels: resolved.levels }), BARS);
  const ray = svg.match(/<g class="level-lines"[^>]*><line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)"/);
  assert.ok(ray, "the resolved level draws a ray");
  assert.equal(ray[1], fx(xAtExpected(Date.parse("2026-11-23T15:00:00Z"))), "the ray starts at its from");
  assert.equal(ray[2], fx(xAtExpected(Date.parse("2026-11-23T15:30:00Z"))), "the ray ends at its to");
  const name = svg.match(/<text x="([\d.]+)"[^>]*>PDH<\/text>/);
  assert.ok(name, "the level name is drawn");
  assert.equal(name[1], fx(xAtExpected(Date.parse("2026-11-23T15:30:00Z")) - 6), "the name sits at the end of its ray");
});

test("timebox render: an unbounded level still spans the full width (today's geometry)", () => {
  const svg = renderChartSvg(docWith({ levels: [{ price: 6000.5, label: "PDH", role: "resistance" }] }), BARS);
  const ray = svg.match(/<g class="level-lines"[^>]*><line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)"/);
  assert.ok(ray);
  assert.equal(ray[1], fx(LEFT));
  assert.equal(ray[2], fx(RIGHT));
});

test("timebox render: an extent entirely outside the window draws nothing and does not stretch the scale", () => {
  const boxed = { from: "2026-11-23T18:00:00Z", to: "2026-11-23T19:00:00Z" };
  const reportA = emptyReport();
  const svg = renderChartSvg(docWith({
    shelves: [{ low: 5990, high: 5995, label: "LATER", constituents: [], ...boxed }],
    levels: [
      { price: 5998, label: "LATEIN", role: "neutral", ...boxed },
      { price: 6050, label: "LATEFAR", role: "resistance", ...boxed },
    ],
  }), BARS, { report: reportA });
  assert.ok(!svg.includes('class="shelf"'), "the out-of-window shelf is not drawn");
  assert.ok(!svg.includes('class="level-lines"'), "the out-of-window level draws no ray");
  assert.ok(!svg.includes("LATEFAR"), "and earns no off-scale badge");
  const reportB = emptyReport();
  renderChartSvg(docWith({}), BARS, { report: reportB });
  assert.equal(reportA.scaleLow, reportB.scaleLow, "the scale is unstretched from below");
  assert.equal(reportA.scaleHigh, reportB.scaleHigh, "and from above — the far boxed level did not pull the domain");
});
