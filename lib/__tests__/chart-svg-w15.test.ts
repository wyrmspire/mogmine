// W15-A: the price domain stretches toward in-document levels and shelf spans (capped), so a level near
// the action draws as a line instead of an off-scale badge — the owner's TradingView habit. Beyond the
// cap the badge stays. Bars are the Nov 24 2026 story in miniature: range 7150–7245 (span 95, cap 57).
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { RenderReport } from "../chart-svg/telemetry.ts";
import { fx } from "../chart-svg/geometry.ts";
import type { Candle } from "../trades.ts";

const START = Date.parse("2026-11-24T14:30:00Z"); // 08:30 CT
const MIN5 = 300_000;

/** Twenty quiet 5m bars whose extremes are exactly 7150 (bar 1 low) and 7245 (bar 0 high). */
const BARS: Candle[] = Array.from({ length: 20 }, (_, i) => ({
  time: START + i * MIN5,
  open: 7195, high: i === 0 ? 7245 : 7210, low: i === 1 ? 7150 : 7185, close: 7200, volume: 0,
}));

const BASE = { symbol: "mes", timeframe: "5m", from: "2026-11-24T14:30:00Z", to: "2026-11-24T16:10:00Z", width: 960, height: 560, layers: { candles: true, standard: false } };
function doc(layers: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, layers: { ...BASE.layers, ...layers } });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}
function render(d: ChartDocument): { svg: string; report: RenderReport } {
  const report = emptyReport();
  return { svg: renderChartSvg(d, BARS, { report }), report };
}

// No title, no volume pane: top = 26, price pane is 512 px tall (560 − 26 − 22), left = 8, right = 896.
const yAt = (report: RenderReport, p: number) => 26 + ((report.scaleHigh - p) / (report.scaleHigh - report.scaleLow)) * 512;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("scale: levels modestly outside the bar range stretch the domain and draw as lines at their y", () => {
  // PDC 7254.5 is 9.5 above the bar high; ONL 7100 is 50 below the bar low. Cap is 0.6 × 95 = 57: both in.
  const { svg, report } = render(doc({
    levels: [{ price: 7254.5, label: "PDC", role: "neutral" }, { price: 7100, label: "ONL", role: "support" }],
    annotations: [{ at: "2026-11-24T15:05:00Z", price: 7218, text: "Short — failed push" }],
  }));
  assert.deepEqual(report.offScale, []);
  // Stretched to the levels themselves, then the usual 6% pad: 7100 − 9.27 and 7254.5 + 9.27.
  assert.ok(near(report.scaleLow, 7100 - 0.06 * 154.5), `scaleLow ${report.scaleLow}`);
  assert.ok(near(report.scaleHigh, 7254.5 + 0.06 * 154.5), `scaleHigh ${report.scaleHigh}`);
  for (const p of [7254.5, 7100]) {
    const y = fx(yAt(report, p));
    assert.ok(svg.includes(`<line x1="8" y1="${y}" x2="896" y2="${y}"`), `level line at y=${y} for ${p}`);
  }
  assert.doesNotMatch(svg, /off-scale/);
  // The annotation machinery rides the stretched scale without going off-scale itself.
  assert.deepEqual(report.offScaleNotes, []);
  assert.match(svg, /failed push/);
});

test("scale: levels beyond the cap keep their badges and the domain does not move", () => {
  // PDH 7313.5 is 68.5 above the bar high (cap 57); PDL 6992 is 158 below. Both stay badges.
  const { svg, report } = render(doc({
    levels: [{ price: 7313.5, label: "PDH", role: "resistance" }, { price: 6992, label: "PDL", role: "support" }],
  }));
  assert.deepEqual(report.offScale.map((o) => [o.label, o.direction]), [["PDH", "above"], ["PDL", "below"]]);
  assert.match(svg, /class="off-scale above"/);
  assert.match(svg, /class="off-scale below"/);
  assert.ok(near(report.scaleLow, 7150 - 0.06 * 95), `scaleLow ${report.scaleLow}`);
  assert.ok(near(report.scaleHigh, 7245 + 0.06 * 95), `scaleHigh ${report.scaleHigh}`);
});

test("scale: no levels, or levels inside the range, keep today's bars-only domain", () => {
  // Byte-identity of a no-stretch render is pinned by the golden fixture in chart-svg.test.ts; here the
  // domain itself is pinned: bars 7150–7245 plus the 6% pad, whether levels are absent or already inside.
  for (const d of [doc(), doc({ levels: [{ price: 7200, label: "PP", role: "neutral" }, { price: 7180, label: "S1", role: "support" }] })]) {
    const { report } = render(d);
    assert.ok(near(report.scaleLow, 7144.3), `scaleLow ${report.scaleLow}`);
    assert.ok(near(report.scaleHigh, 7250.7), `scaleHigh ${report.scaleHigh}`);
    assert.deepEqual(report.offScale, []);
  }
});

test("scale: a shelf span stretches the domain when its far edge is within the cap; a farther shelf does not", () => {
  // Far edge 7290 is 45 above the bar high (cap 57): the whole span lands in the domain and the band draws.
  const nearShelf = render(doc({ shelves: [{ low: 7240, high: 7290, label: "Shelf hi", constituents: ["ONH"] }] }));
  assert.ok(near(nearShelf.report.scaleHigh, 7290 + 0.06 * 140), `scaleHigh ${nearShelf.report.scaleHigh}`);
  assert.ok(near(nearShelf.report.scaleLow, 7150 - 0.06 * 140), `scaleLow ${nearShelf.report.scaleLow}`);
  assert.match(nearShelf.svg, /<g class="shelf">/);
  // Far edge 7400 is 155 above: no stretch, not even to the near edge — no band draws, but the
  // shelf no longer vanishes: it badges at the top edge at its nearer (low) edge, like a level.
  const farShelf = render(doc({ shelves: [{ low: 7300, high: 7400, label: "Shelf far", constituents: ["PDH"] }] }));
  assert.ok(near(farShelf.report.scaleHigh, 7250.7), `scaleHigh ${farShelf.report.scaleHigh}`);
  assert.doesNotMatch(farShelf.svg, /<g class="shelf">/);
  assert.match(farShelf.svg, /<g class="off-scale above">/);
  assert.deepEqual(farShelf.report.offScale, [{ label: "Shelf far", price: 7300, direction: "above" }]);
});

test("scale: repeat renders of a stretched chart are byte-identical", () => {
  const d = doc({ levels: [{ price: 7254.5, label: "PDC", role: "neutral" }, { price: 7313.5, label: "PDH", role: "resistance" }] });
  assert.equal(render(d).svg, render(d).svg);
});
