import { describe, it } from "node:test";
import assert from "node:assert/strict";
// Indicator standard (Chris, 2026-12-25): the standard set is the chart
// document DEFAULT; a picture opts out per layer, on the record.
import { parseChartDocument } from "../chart-svg/document.ts";

const base = {
  symbol: "MES",
  timeframe: "5m",
  from: "2026-12-24T14:30:00.000Z",
  to: "2026-12-24T16:00:00.000Z",
  width: 390,
  height: 480,
};

function layersOf(doc: unknown) {
  const parsed = parseChartDocument(doc);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);
  return parsed.ok ? parsed.value.layers : never();
}
function never(): never { throw new Error("unreachable"); }

describe("indicator standard default", () => {
  it("fills the standard set when layers names nothing", () => {
    const layers = layersOf({ ...base, layers: {} });
    assert.equal(layers.vwap, true);
    assert.equal(layers.vwap_bands, true);
    assert.equal(layers.weekly_vwap, true);
    assert.deepEqual(layers.ema, [20, 200]);
    assert.equal(layers.qqe, true);
    assert.equal(layers.volume, "overlay");
    assert.equal(layers.candles, true);
  });

  it("keeps a named opt-out exactly as written", () => {
    const layers = layersOf({ ...base, layers: { qqe: false, volume: "pane", ema: [9] } });
    assert.equal(layers.qqe, false);
    assert.equal(layers.volume, "pane");
    assert.deepEqual(layers.ema, [9]);
    // unnamed layers still fill
    assert.equal(layers.vwap, true);
    assert.equal(layers.weekly_vwap, true);
  });

  it("standard: false opts the whole picture out and stays on the document", () => {
    const layers = layersOf({ ...base, layers: { standard: false } });
    assert.equal(layers.standard, false);
    assert.equal(layers.vwap, undefined);
    assert.equal(layers.qqe, undefined);
    assert.equal(layers.volume, undefined);
    assert.deepEqual(Object.keys(layers).sort(), ["candles", "standard"]);
  });

  it("rejects a non-boolean standard switch", () => {
    const parsed = parseChartDocument({ ...base, layers: { standard: "yes" } });
    assert.equal(parsed.ok, false);
  });
});
