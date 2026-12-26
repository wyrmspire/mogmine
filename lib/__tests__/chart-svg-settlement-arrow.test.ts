// Chris, 2026-12-26: a chart that does not reach settlement says where it is, with a small arrow on the price scale.
import assert from "node:assert/strict";
import test from "node:test";
import { offScaleSettlement } from "../chart-levels.ts";
import { parseChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { DARK } from "../chart-svg/theme.ts";

const M5 = 300_000, FROM = "2026-12-16T15:00:00Z", N = 40;
const bars = Array.from({ length: N }, (_, i) => ({ time: Date.parse(FROM) + i * M5, open: 7000, high: 7010, low: 6990, close: 7001, volume: 100 + i }));
const level = (label: string, price: number, more = {}) => ({ label, price, role: "neutral", ...more });
function draw(levels: object[], layers: object = {}, options: Parameters<typeof renderChartSvg>[2] = {}) {
  const doc = parseChartDocument({ symbol: "MES", timeframe: "5m", from: FROM, to: new Date(Date.parse(FROM) + N * M5).toISOString(), width: 380, height: 330, layers: { ...layers, levels } });
  if (!doc.ok) throw new Error(doc.error);
  return renderChartSvg(doc.value, bars, options);
}
const arrow = (svg: string) => svg.match(/<g class="settlement-arrow (above|below)"><title>([^<]*)<\/title><path d="[^"]*" fill="([^"]*)"/)?.slice(1) ?? null;

test("settlement above or below the scale gets an arrow in its own colour, once", () => {
  for (const [price, side] of [[7100, "above"], [6900, "below"]] as const) {
    const svg = draw([level("Settlement", price)]);
    assert.deepEqual(arrow(svg), [side, `Settlement ${price}.00`, DARK.settlement]);
    assert.ok(!svg.includes('class="off-scale '), "no second mark for it");
  }
});

test("settlement on the chart keeps its line and gets no arrow", () => {
  const svg = draw([level("Settlement", 7005), level("PDC", 7100)]);
  assert.equal(arrow(svg), null);
  assert.match(svg, />Settlement</);
});

test("no settlement given means no arrow", () => assert.equal(arrow(draw([level("ONH", 7100)])), null));

test("three nearer levels on the same side cannot push settlement out", () => {
  const svg = draw([...[7050, 7060, 7070].map((p, i) => level(`L${i}`, p)), level("Settlement", 7200)]);
  assert.equal(arrow(svg)?.[0], "above");
  assert.equal(svg.match(/class="off-scale above"/g)?.length, 3);
});

test("PDC stands in hollow and keeps its name; a made-up settlement does not count", () => {
  const svg = draw([level("PDC", 7100)]);
  assert.deepEqual(arrow(svg), ["above", "Prior close (settlement not known) 7100.00", "none"]);
  assert.match(svg, />PDC 7100\.00</);
  assert.equal(arrow(draw([level("Settlement", 7100, { truth: "hypothetical" })])), null);
});

test("a made-up level at the same price does not hide the real settlement", () => {
  assert.equal(arrow(draw([level("Settlement", 7100), level("Idea", 7100, { truth: "hypothetical" })]))?.[0], "above");
});

test("price tags stacked past the bottom push the arrow clear, and no axis word sits on it", () => {
  const svg = draw([...Array.from({ length: 8 }, (_, i) => level(`L${i}`, 6978.25 + i * 0.5)), level("Settlement", 6900)], { volume: "pane" });
  const top = Number(svg.match(/settlement-arrow below"><title>[^<]*<\/title><path d="M[\d.]+ ([\d.]+)/)![1]);
  const pills = [...svg.matchAll(/<rect x="318" y="([\d.]+)" width="60" height="14"/g)].map((m) => Number(m[1]) + 14);
  assert.equal(pills.length, 8);
  assert.ok(Math.max(...pills) < top, `tags end at ${Math.max(...pills)}, arrow starts at ${top}`);
  const words = [...svg.matchAll(/<text x="324" y="([\d.]+)" font-size="(\d+)"/g)].map((m) => [Number(m[1]) - Number(m[2]) * 0.8, Number(m[1])]);
  assert.ok(words.length > 0);
  for (const [a, b] of words) assert.ok(b < top || a > top + 8, `axis word ${a}-${b} on the arrow at ${top}`);
});

test("the shared choice: real settlement first, edges count as on the chart, 3 PM close is not settlement", () => {
  const at = (names: string, price: number) => ({ names, price });
  assert.deepEqual(offScaleSettlement([at("PDC", 50), at("Settlement", 120)], 90, 110), { price: 120, direction: "above", approximate: false });
  assert.equal(offScaleSettlement([at("Settlement", 110)], 90, 110), null);
  assert.equal(offScaleSettlement([at("3 PM close", 120)], 90, 110), null);
  for (const name of ["PDC (proxy)", "Settlement (proxy)", "Settlement proxy"]) assert.equal(offScaleSettlement([at(name, 80)], 90, 110)?.approximate, true);
});

test("levelStretch 0 keeps the candles full size: a level just past the edge is marked there, not drawn", () => {
  const near = [level("Settlement", 7013), level("ONL", 6987)];
  assert.equal(arrow(draw(near)), null, "by default the scale stretches to it");
  const svg = draw(near, {}, { levelStretch: 0 });
  assert.equal(arrow(svg)?.[0], "above");
  assert.match(svg, /class="off-scale below"/);
  const grid = (text: string) => text.match(/<g class="candles[\s\S]*?<\/g>/)?.[0];
  assert.equal(grid(svg), grid(draw([], {}, { levelStretch: 0 })));
  assert.notEqual(grid(draw(near)), grid(svg));
});
