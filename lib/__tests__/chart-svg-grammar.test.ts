// Owner's chart grammar (2026-12-02, from his own TradingView chart): "opaque zones and little text and
// finest lines", and "green for support, red for resist". Zones go flat (no hatching), structural lines go
// hairline, labels shrink to small muted text at the right edge, and colour carries a level's role while
// line style keeps carrying its truth class (docs/35 §5).
// Refinement (same day, the owner's words): "dashed lines for levels, light zones, little letters,
// turquoise settlement (pdc fallback)". Level rays are dashed — verified and plan alike; only the
// hypothetical keeps the dotted truth dash. Zone fills lighten to one shared wash, labels shrink again,
// and the settlement family (PDC included) leaves the neutral grey for turquoise.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument, ChartLevelInput } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { DARK, LIGHT, levelColor } from "../chart-svg/theme.ts";
import type { Candle } from "../trades.ts";

const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420 };

/** A document built the way the server builds one (layers attached after parsing). */
function docWith(layers: ChartDocument["layers"]): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, layers: {} });
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.value, layers };
}

function textTag(svg: string, body: string): string {
  const m = svg.match(new RegExp(`<text[^>]*>${body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</text>`));
  assert.ok(m, `text "${body}" is drawn`);
  return m[0];
}

// Prices sit inside the bars20 window (5985.25-6001) so every level draws as a ray, not an edge badge.
const LEVELS: ChartLevelInput[] = [
  { price: 6000.5, label: "PDH", role: "resistance" },
  { price: 5992, label: "PDL", role: "support" },
  { price: 5998, label: "PDC", role: "neutral" },
  { price: 6000, label: "ADR High", role: "adr" },
  { price: 5989, label: "ADR Low", role: "adr" },
];

// ---- flat zones -----------------------------------------------------------------------------------------------------------

test("grammar: zones are flat — no hatch pattern is defined or referenced", () => {
  const svg = renderChartSvg(docWith({
    positions: [{ side: "long", entry: 5999, stop: 5995, target: 6006, entry_at: "2026-11-23T15:00:00Z", exit: 6003, exit_at: "2026-11-23T15:40:00Z" }],
  }), BARS);
  assert.doesNotMatch(svg, /mm-hatch|<pattern/, "the diagonal hatch is gone from defs and fills alike");
  assert.ok(svg.includes(`fill="${DARK.risk}" fill-opacity="0.1"`), "the risk zone is one flat light fill");
  assert.ok(svg.includes(`fill="${DARK.reward}" fill-opacity="0.1"`), "the reward zone shares the same light wash");
  const stop = textTag(svg, "STOP 5995.00");
  assert.ok(stop.includes('font-size="8"'), "the STOP label shrinks with the rest of the text");
  assert.ok(stop.includes('fill-opacity="0.75"'), "and lightens with it");

  // Short, mirrored: the stop zone above entry is the red-family risk fill, the target below the green-family reward.
  const short = renderChartSvg(docWith({
    positions: [{ side: "short", entry: 5999, stop: 6004, target: 5992, entry_at: "2026-11-23T15:00:00Z" }],
  }), BARS);
  assert.ok(short.includes(`fill="${DARK.risk}" fill-opacity="0.1"`));
  assert.ok(short.includes(`fill="${DARK.reward}" fill-opacity="0.1"`));
  assert.doesNotMatch(short, /mm-hatch|<pattern/);
});

test("grammar: shelves are flat with hairline edges; the hue stands (the shelf model carries no role)", () => {
  const svg = renderChartSvg(docWith({
    shelves: [{ low: 5994, high: 6002, label: "Shelf: sellers", constituents: ["PDH rejection"] }],
  }), BARS);
  assert.ok(svg.includes(`fill="${DARK.shelf}" fill-opacity="0.1"`), "one flat light fill, no pattern — the shared zone wash");
  assert.ok(svg.includes(`stroke="${DARK.shelf}" stroke-width="0.75"`), "shelf edges are hairlines");
});

// ---- colour carries role ----------------------------------------------------------------------------------------------------

test("grammar: levelColor maps roles and canonical names, and never guesses an ADR band", () => {
  assert.equal(levelColor(DARK, "resistance", "PDH"), DARK.levels.resistance);
  assert.equal(levelColor(DARK, "resistance", "ONH"), DARK.levels.resistance);
  assert.equal(levelColor(DARK, "support", "PDL"), DARK.levels.support);
  assert.equal(levelColor(DARK, "support", "ONL"), DARK.levels.support);
  assert.equal(DARK.settlement, "#4FB3A9", "the settlement turquoise, pinned");
  assert.equal(levelColor(DARK, "neutral", "PDC"), DARK.settlement, "PDC is the settlement fallback: turquoise");
  assert.equal(levelColor(DARK, "neutral", "Settlement"), DARK.settlement);
  assert.equal(levelColor(DARK, "neutral", "PDC (proxy)"), DARK.settlement, "the proxy reads the same");
  assert.equal(levelColor(DARK, "neutral", "3 PM Close"), DARK.settlement);
  assert.equal(levelColor(DARK, "neutral", "PP"), DARK.levels.neutral, "the pivot stays grey");
  assert.equal(levelColor(DARK, "neutral", "POC"), DARK.levels.neutral, "the POC stays grey");
  assert.equal(levelColor(LIGHT, "neutral", "PDC"), LIGHT.settlement, "the light palette follows");
  assert.equal(levelColor(DARK, "adr", "ADR High"), DARK.levels.resistance);
  assert.equal(levelColor(DARK, "adr", "ADR inner high"), DARK.levels.resistance);
  assert.equal(levelColor(DARK, "adr", "ADR Low"), DARK.levels.support);
  assert.equal(levelColor(DARK, "adr", "ADR inner low"), DARK.levels.support);
  assert.equal(levelColor(DARK, "adr", "PDH / ADR High"), DARK.levels.resistance, "a merged name still reads");
  assert.equal(levelColor(DARK, "adr", "PDL / ADR Low"), DARK.levels.support);
  assert.equal(levelColor(DARK, "adr", "ADR"), DARK.levels.neutral, "a name that reads neither way is not guessed");
  assert.equal(levelColor(DARK, "adr", "ADR High / ADR Low"), DARK.levels.neutral, "both ways is a guess too far");
  assert.equal(levelColor(LIGHT, "adr", "ADR Low"), LIGHT.levels.support, "the light palette follows the same map");
});

test("grammar: a high level paints red, a low level green, settlement turquoise — line and label alike", () => {
  const svg = renderChartSvg(docWith({ levels: LEVELS }), BARS);
  const line = (color: string) => new RegExp(`<line x1="8" y1="[\\d.]+" x2="736" y2="[\\d.]+" stroke="${color}" stroke-width="0\\.75"`);
  assert.match(svg, line(DARK.levels.resistance), "the PDH ray is a red hairline");
  assert.match(svg, line(DARK.levels.support), "the PDL ray is a green hairline");
  assert.match(svg, line(DARK.settlement), "the PDC ray is a turquoise hairline");
  assert.ok(textTag(svg, "PDH").includes(`fill="${DARK.levels.resistance}"`), "the PDH label is red");
  assert.ok(textTag(svg, "PDL").includes(`fill="${DARK.levels.support}"`), "the PDL label is green");
  assert.ok(textTag(svg, "PDC").includes(`fill="${DARK.settlement}"`), "the PDC label is turquoise");
  assert.ok(textTag(svg, "ADR High").includes(`fill="${DARK.levels.resistance}"`), "ADR High reads red from its name");
  assert.ok(textTag(svg, "ADR Low").includes(`fill="${DARK.levels.support}"`), "ADR Low reads green from its name");
});

// ---- little text ------------------------------------------------------------------------------------------------------------

test("grammar: level labels sit small and muted at the right edge of the plot", () => {
  const svg = renderChartSvg(docWith({ levels: LEVELS }), BARS);
  for (const name of ["PDH", "PDL", "PDC", "ADR High", "ADR Low"]) {
    const tag = textTag(svg, name);
    assert.ok(tag.startsWith('<text x="730"'), `${name}: right edge (plot right 736, label ends 6 px inside)`);
    assert.ok(tag.includes('text-anchor="end"'), `${name}: end-anchored`);
    assert.ok(tag.includes('font-size="8"'), `${name}: little`);
    assert.ok(tag.includes('font-weight="400"'), `${name}: light`);
    assert.ok(tag.includes('fill-opacity="0.75"'), `${name}: muted`);
  }
});

test("grammar: annotation plates are slimmed — smaller text, tighter plate, muted border", () => {
  const svg = renderChartSvg(docWith({
    annotations: [{ at: "2026-11-23T15:00:00Z", price: 5999, text: "Failed push" }],
  }), BARS);
  const plate = svg.match(/<rect class="note-plate"[^>]*>/);
  assert.ok(plate, "the note still rides on a plate");
  assert.ok(plate[0].includes('height="15"'), "a tighter plate");
  assert.ok(plate[0].includes('stroke-opacity="0.3"'), "a muted border");
  assert.ok(textTag(svg, "Failed push").includes('font-size="9"'), "smaller note text");
});

// ---- truth keeps its own channel ----------------------------------------------------------------------------------------------

test("grammar: level rays are dashed whatever the truth — only the hypothetical dots; colour still carries role", () => {
  const ray = (svg: string) => svg.match(new RegExp(`<line x1="8"[^>]*stroke="${DARK.levels.resistance}"[^>]*\\/>`));
  const plan = renderChartSvg(docWith({ levels: [{ price: 6000.5, label: "PDH", role: "resistance", truth: "plan" }] }), BARS);
  assert.ok(ray(plan)?.[0].includes('stroke-dasharray="7 4"'), "a plan level dashes");
  assert.ok(ray(plan)?.[0].includes(`stroke="${DARK.levels.resistance}"`), "and the ray is still red");

  const verified = renderChartSvg(docWith({ levels: [{ price: 6000.5, label: "PDH", role: "resistance", truth: "verified" }] }), BARS);
  assert.ok(ray(verified)?.[0].includes('stroke-dasharray="7 4"'), "a verified level dashes too — the grammar wins for levels");
  assert.ok(ray(verified)?.[0].includes(`stroke="${DARK.levels.resistance}"`), "verified resistance is the same red");

  const plain = renderChartSvg(docWith({ levels: [{ price: 6000.5, label: "PDH", role: "resistance" }] }), BARS);
  assert.ok(ray(plain)?.[0].includes('stroke-dasharray="7 4"'), "no truth class: still dashed");

  const hyp = renderChartSvg(docWith({ levels: [{ price: 6000.5, label: "PDH", role: "resistance", truth: "hypothetical" }] }), BARS);
  assert.ok(ray(hyp)?.[0].includes('stroke-dasharray="2 3"'), "the hypothetical alone keeps the dotted ray");
  assert.match(hyp, /PDH · HYP/, "and its HYP tag, so invented levels stand apart");
});
// ---- the 2026-12-05 corrections (the owner, on the Wave 25-A package render) ---------------------------------
// "the candles should be on top and don't need borders also vah and val dont need to be a zone".
// His correction right after pinned the middle clause: "don't need borders" is the CANDLES' —
// candle bodies are fill only. Zones KEEP their borders (the shelf test above still pins the
// hairline edges), and the value area loses its wash for three rays.

test("grammar: the candles paint on top — washes and lines below them, marks above", () => {
  const svg = renderChartSvg(docWith({
    levels: LEVELS,
    shelves: [{ low: 5994, high: 6002, label: "Shelf: sellers", constituents: ["PDH rejection"] }],
    positions: [{ side: "long", entry: 5999, stop: 5995, target: 6006, entry_at: "2026-11-23T15:00:00Z", exit: 6003, exit_at: "2026-11-23T15:40:00Z" }],
    vwap: true, ema: [9],
  }), BARS);
  const at = (needle: string) => { const i = svg.indexOf(needle); assert.ok(i >= 0, `${needle} is drawn`); return i; };
  const candles = at('class="candles"');
  assert.ok(at('class="shelves"') < candles, "the shelf wash paints under the candles");
  assert.ok(at('class="position-zones"') < candles, "the position zone fills paint under the candles");
  assert.ok(at('class="level-lines"') < candles, "the level rays paint under the candles");
  assert.ok(at('class="vwap"') < candles, "the VWAP line paints under the candles");
  assert.ok(at('class="ema"') < candles, "the EMA lines paint under the candles");
  assert.ok(candles < at('class="levels"'), "the level names and pills paint above the candles");
  assert.ok(candles < at('class="positions"'), "the position lines and labels paint above the candles");
  assert.ok(candles < svg.indexOf("STOP 5995.00"), "the STOP label paints above the candles");
});

test("grammar: candle bodies are fill only — no outline stroke; wicks keep the body colour", () => {
  const svg = renderChartSvg(docWith({}), BARS);
  for (const color of [DARK.up, DARK.down]) {
    const bodies = [...svg.matchAll(new RegExp(`<rect[^>]*fill="${color}"[^>]*/>`, "g"))].map((m) => m[0]);
    assert.ok(bodies.length > 0, `candles in ${color} are drawn`);
    for (const b of bodies) assert.ok(!b.includes("stroke="), `a ${color} body carries no border: ${b}`);
  }
});

test("grammar: VAH and VAL are lines, not a zone — no wash spans the value area", () => {
  const rth = Date.parse("2026-11-09T14:30:00Z");
  const parsed = parseChartDocument({ symbol: "MES", timeframe: "1m", from: new Date(rth).toISOString(), to: new Date(rth + 20 * 60_000).toISOString(), width: 600, height: 300, layers: { candles: true, value_area: true } });
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const bars: Candle[] = Array.from({ length: 20 }, (_, i) => { const p = 100 + i / 10; return { time: rth + i * 60_000, open: p, high: p + 1, low: p - 1, close: p, volume: 10 }; });
  const svg = renderChartSvg(parsed.value, bars);
  const va = svg.match(/<g class="value-area">[\s\S]*?<\/g>/);
  assert.ok(va, "the value area draws");
  assert.doesNotMatch(va[0], /<rect/, "no filled band spans VAH to VAL");
  assert.ok(va[0].includes(`stroke="${DARK.levels.resistance}"`), "VAH is a resistance-red ray");
  assert.ok(va[0].includes(`stroke="${DARK.levels.neutral}"`), "POC is a neutral-grey ray");
  assert.ok(va[0].includes(`stroke="${DARK.levels.support}"`), "VAL is a support-green ray");
  for (const label of ["VAH", "POC", "VAL"]) assert.ok(textTag(svg, label).includes('font-size="8"'), `${label}: the little right-edge label`);
});
