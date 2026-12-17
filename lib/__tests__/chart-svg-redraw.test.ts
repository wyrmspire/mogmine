// Agent redraw v1 (chart-surfaces slice 3): the one-line diff that travels with a redrawn
// picture, at Chris's average-trade scale (15 stop / 20 target). Synthetic documents only.
import test from "node:test";
import assert from "node:assert/strict";
import { parseChartDocument } from "../chart-svg/document.ts";
import { diffChartDocuments, invalidationLine, knownFromLine } from "../chart-svg/redraw.ts";
import { splitChartRequest } from "../chart-svg/request.ts";

const BASE = {
  symbol: "MES", timeframe: "5m",
  from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z",
  width: 800, height: 420, decision_at: "2026-11-23T15:30:00Z",
  layers: {
    candles: true, vwap: true, vwap_bands: true,
    levels: [{ price: 6015.5, label: "first obstacle", role: "resistance", known_at: "2026-11-23T14:30:00Z" }],
    positions: [{ side: "long", entry: 6004, stop: 5989, target: 6024, entry_at: "2026-11-23T15:30:00Z", truth: "plan" }],
  },
};
function doc(mut: (d: typeof BASE) => void = () => {}) {
  const raw = JSON.parse(JSON.stringify(BASE)) as typeof BASE;
  mut(raw);
  const p = parseChartDocument(raw);
  if (!p.ok) throw new Error(p.error);
  return p.value;
}

test("redraw: identical drawing says same decision, nothing moved", () => {
  const diff = diffChartDocuments(doc(), doc());
  assert.equal(diff.same_decision, true);
  assert.deepEqual(diff.changes, []);
  assert.equal(diff.line, "Same decision, redrawn clean - nothing moved");
});

test("redraw: stop moved 1.00 is the headline, decision still same", () => {
  const diff = diffChartDocuments(doc(), doc((d) => { d.layers.positions[0].stop = 5990; }));
  assert.equal(diff.same_decision, true);
  assert.equal(diff.line, "Same decision: stop 5,989.00 -> 5,990.00 (+1.00)");
});

test("redraw: window extension alone keeps the decision", () => {
  const diff = diffChartDocuments(doc(), doc((d) => { d.to = "2026-11-23T16:40:00Z"; }));
  assert.equal(diff.same_decision, true);
  assert.match(diff.line, /^Same decision: window /);
});

test("redraw: a moved decision instant is a changed decision, said plainly", () => {
  const diff = diffChartDocuments(doc(), doc((d) => { d.decision_at = "2026-11-23T15:35:00Z"; }));
  assert.equal(diff.same_decision, false);
  assert.match(diff.line, /^Decision changed: decision moved to /);
});

test("redraw: levels added, dropped and moved are named with prices", () => {
  const diff = diffChartDocuments(doc(), doc((d) => {
    d.layers.levels = [{ price: 6000, label: "PDL", role: "support", known_at: "2026-11-23T14:30:00Z" }] as never;
  }));
  assert.ok(diff.changes.some((c) => c === "PDL added at 6,000.00"));
  assert.ok(diff.changes.some((c) => c === "first obstacle dropped"));
});

test("redraw: invalidation and known-from ride along in plain words", () => {
  assert.equal(invalidationLine(doc()), "dead below 5,989.00 (stop, 15.00 risk)");
  assert.equal(knownFromLine(doc()), "levels knowable from 08:30 CT");
  const noStop = doc((d) => { delete (d.layers.positions[0] as Record<string, unknown>).stop; });
  assert.equal(invalidationLine(noStop), null);
});

test("redraw: previous rides beside the document, never inside it", () => {
  const split = splitChartRequest({ ...BASE, previous: BASE, preview: "png" });
  assert.equal(split.ok, true);
  if (split.ok) {
    assert.deepEqual(split.previous, BASE);
    assert.equal("previous" in split.document, false);
  }
  assert.equal(splitChartRequest({ ...BASE, previous: "yesterday" }).ok, false);
  const none = splitChartRequest(BASE);
  assert.equal(none.ok && none.previous, null);
});
