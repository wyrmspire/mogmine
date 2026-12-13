// Off-domain clustered shelves badge instead of vanishing. Production shape (verified live
// 2026-12-05, build 5685ca6): the 2026-11-23 MES session's ONL 6992, ADR inner low 6991.5 and
// S1 6991.25 chain into one shelf under cluster_shelves, but the shelf sat below the chart's
// price domain — beyond the W15-A stretch cap — and shelvesLayer had no off-scale path, so the
// three levels silently disappeared from the clustered render while the non-clustered control
// badged them individually. A shelf wholly outside the domain now badges at the plot edge with
// its combined label at its nearer edge's price, exactly as a level does.
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { emptyReport } from "../chart-svg/telemetry.ts";
import type { RenderReport } from "../chart-svg/telemetry.ts";
import { clusterShelves } from "../chart-svg/cluster.ts";
import type { ClusterLevelInput } from "../chart-svg/cluster.ts";
import type { Candle } from "../trades.ts";

const START = Date.parse("2026-11-24T14:30:00Z"); // 08:30 CT
const MIN5 = 300_000;

/** Twenty quiet 5m bars spanning 7150–7245 (span 95, stretch cap 57) — the w15 miniature. */
const BARS: Candle[] = Array.from({ length: 20 }, (_, i) => ({
  time: START + i * MIN5,
  open: 7195, high: i === 0 ? 7245 : 7210, low: i === 1 ? 7150 : 7185, close: 7200, volume: 0,
}));

const BASE = { symbol: "mes", timeframe: "5m", from: "2026-11-24T14:30:00Z", to: "2026-11-24T16:10:00Z", width: 960, height: 560, layers: { candles: true } };
function doc(layers: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, layers: { ...BASE.layers, ...layers } });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}
function render(d: ChartDocument): { svg: string; report: RenderReport } {
  const report = emptyReport();
  return { svg: renderChartSvg(d, BARS, { report }), report };
}

/** The live Nov 23 chain, as the engine states it: three levels within 0.75 pt of each other. */
const NOV23_CHAIN: ClusterLevelInput[] = [
  { key: "onl", label: "ONL", price: 6992, role: "support" },
  { key: "adr_inner_low", label: "ADR inner low", price: 6991.5, role: "adr" },
  { key: "s1", label: "S1", price: 6991.25, role: "support" },
];

test("the nov 23 chain clusters into one shelf under the implemented rule", () => {
  const out = clusterShelves(NOV23_CHAIN, { center: 7200 });
  assert.deepEqual(out.shelves, [
    { low: 6991.25, high: 6992, label: "ONL / ADR inner low / S1", constituents: ["ONL", "ADR inner low", "S1"] },
  ]);
  assert.deepEqual(out.lines, []);
});

test("a clustered shelf wholly below the domain badges at the bottom edge with its combined label", () => {
  const { shelves } = clusterShelves(NOV23_CHAIN, { center: 7200 });
  const { svg, report } = render(doc({ shelves }));
  // No band is drawn (the span is out of the picture) and the domain does not stretch to it:
  // the far edge is 158.75 below the bar low, far beyond the 57-point cap.
  assert.doesNotMatch(svg, /<g class="shelf">/);
  assert.ok(Math.abs(report.scaleLow - (7150 - 0.06 * 95)) < 1e-6, `scaleLow ${report.scaleLow}`);
  // The badge carries the combined label at the shelf's nearer (high) edge price.
  assert.match(svg, /<g class="off-scale below">/);
  assert.match(svg, />ONL \/ ADR inner low \/ S1 6992\.00</);
  assert.deepEqual(report.offScale, [{ label: "ONL / ADR inner low / S1", price: 6992, direction: "below" }]);
  assert.deepEqual(report.dropped, []);
});

test("a clustered shelf wholly above the domain badges at the top edge at its low edge price", () => {
  const above: ClusterLevelInput[] = [
    { key: "r2", label: "R2", price: 7310, role: "resistance" },
    { key: "week_high", label: "Wk high", price: 7309.5, role: "resistance" },
  ];
  const { shelves } = clusterShelves(above, { center: 7200 });
  assert.equal(shelves.length, 1);
  const { svg, report } = render(doc({ shelves }));
  assert.doesNotMatch(svg, /<g class="shelf">/);
  assert.match(svg, /<g class="off-scale above">/);
  assert.match(svg, />R2 \/ Wk high 7309\.50</);
  assert.deepEqual(report.offScale, [{ label: "R2 / Wk high", price: 7309.5, direction: "above" }]);
});

test("an in-domain clustered shelf still draws as a band and does not badge", () => {
  const inside: ClusterLevelInput[] = [
    { key: "pdh_globex", label: "PDH", price: 7213, role: "support" },
    { key: "onh", label: "ONH", price: 7210, role: "support" },
  ];
  const { shelves } = clusterShelves(inside, { center: 7200 });
  const { svg, report } = render(doc({ shelves }));
  assert.match(svg, /<g class="shelf">/);
  assert.match(svg, /PDH \/ ONH/);
  assert.doesNotMatch(svg, /off-scale/);
  assert.deepEqual(report.offScale, []);
});

test("control: the same levels unclustered badge individually, exactly as before", () => {
  const levels = NOV23_CHAIN.map((l) => ({ price: l.price, label: l.label, role: l.role }));
  const { svg, report } = render(doc({ levels }));
  assert.equal(svg.match(/<g class="off-scale below">/g)?.length, 3);
  assert.deepEqual(report.offScale.map((o) => o.label), ["ONL", "ADR inner low", "S1"]);
  assert.doesNotMatch(svg, /ONL \/ ADR inner low \/ S1/);
});

test("control: no shelves, no shelf badge — the plain render is unchanged", () => {
  const { svg, report } = render(doc());
  assert.doesNotMatch(svg, /off-scale/);
  assert.deepEqual(report.offScale, []);
});

test("the badge stack is distance-ordered: a nearer shelf outranks a farther level", () => {
  const { shelves } = clusterShelves(NOV23_CHAIN, { center: 7200 });
  const { svg, report } = render(doc({
    levels: [{ price: 6980, label: "PDL", role: "support" }],
    shelves,
  }));
  assert.equal(svg.match(/<g class="off-scale below">/g)?.length, 2);
  assert.deepEqual(report.offScale.map((o) => o.label), ["PDL", "ONL / ADR inner low / S1"]);
  // Both badges anchor at the left edge (x = left + 23 = 31). The shelf's nearer edge (6992)
  // sits closer to the domain than PDL (6980), so the shelf takes the slot nearest the edge
  // (larger y, hugging the bottom) and the level stacks above it: distance decides, not class.
  const yOf = (label: string) => Number(svg.match(new RegExp(`<text x="31" y="([\\d.]+)"[^>]*>${label}`))?.[1]);
  assert.ok(yOf("ONL") > yOf("PDL"), `shelf badge y ${yOf("ONL")} vs level badge y ${yOf("PDL")}`);
});

test("the 3-per-side badge cap counts levels and shelves together; overflow drops by name", () => {
  const { shelves } = clusterShelves(NOV23_CHAIN, { center: 7200 });
  const { svg, report } = render(doc({
    levels: [
      { price: 6990, label: "L1", role: "support" },
      { price: 6980, label: "L2", role: "support" },
      { price: 6970, label: "L3", role: "support" },
    ],
    shelves,
  }));
  assert.equal(svg.match(/<g class="off-scale below">/g)?.length, 3);
  // Distance order: the shelf (nearer edge 6992) is nearest, then L1 (6990) and L2 (6980);
  // L3 (6970) is farthest, so L3 is the badge the cap drops \u2014 by name, not silence.
  assert.match(svg, />ONL \/ ADR inner low \/ S1 6992\.00</);
  assert.deepEqual(report.offScale.map((o) => o.label), ["L1", "L2", "L3", "ONL / ADR inner low / S1"]);
  assert.deepEqual(report.dropped, [{ label: "L3", reason: "badge_cap" }]);
});

test("nov 23 shape: the clustered shelf badges and the farthest level (PDL) is the cap drop", () => {
  // The production miss (build 287614d): below the domain sat the clustered shelf at
  // 6991.25\u20136992 plus three levels from the real session \u2014 RTH close 6943.75, ADR Low
  // 6927.75, PDL 6898. Class-first ordering badged the three levels and dropped the shelf even
  // though the shelf was nearest; distance ordering badges the shelf and drops PDL, the farthest.
  const { shelves } = clusterShelves(NOV23_CHAIN, { center: 7200 });
  const { svg, report } = render(doc({
    levels: [
      { price: 6943.75, label: "RTH close", role: "neutral" },
      { price: 6927.75, label: "ADR Low", role: "adr" },
      { price: 6898, label: "PDL", role: "support" },
    ],
    shelves,
  }));
  assert.equal(svg.match(/<g class="off-scale below">/g)?.length, 3);
  assert.match(svg, />ONL \/ ADR inner low \/ S1 6992\.00</);
  assert.doesNotMatch(svg, />PDL 6898\.00</);
  assert.deepEqual(report.dropped, [{ label: "PDL", reason: "badge_cap" }]);
});
