import test from "node:test";
import assert from "node:assert/strict";
import { levelInteraction } from "../strategy-lab/skills/interaction.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import type { SkillContext } from "../strategy-lab/types.ts";

function context(at: string, symbol = "MES"): SkillContext {
  const start = Date.parse(at);
  const series = buildBarSeries(symbol, Array.from({ length: 15 }, (_, i) => ({
    time: start + i * 60_000, open: 7313, high: 7314, low: 7312, close: 7313.5, volume: 10,
  })));
  return { series, i: 14, params: { level: "pdh", bridgeLevelsetId: "2026-11-24-levelset5-fe89c071931b" },
    spec: { symbol, tickSize: .25, pointValueUsd: 5 }, rSizeUsd: 0,
    levels: { asOf: start + 900_000, levels: [], byKey: new Map() } };
}
test("explicit Bridge interaction ID cannot select a different session or instrument", () => {
  assert.equal(levelInteraction.compute(context("2026-11-24T15:00:00Z")).ok, true);
  assert.equal(levelInteraction.compute(context("2026-11-25T15:00:00Z")).ok, false);
  assert.equal(levelInteraction.compute(context("2026-11-24T15:00:00Z", "ES")).ok, false);
});
test("Bridge interaction requires a consistent visible clock and cannot expose a future cutoff", () => {
  assert.equal(levelInteraction.compute(context("2026-11-24T14:00:00Z")).ok, false);
  const ctx = context("2026-11-24T15:00:00Z");
  ctx.series.sessionDate[14] = "2026-11-25";
  assert.equal(levelInteraction.compute(ctx).ok, false);
  const wrongSymbol = context("2026-11-24T15:00:00Z");
  wrongSymbol.spec = { ...wrongSymbol.spec, symbol: "ES" };
  assert.equal(levelInteraction.compute(wrongSymbol).ok, false);
});
test("Bridge level must still predate the entire observed three-bar window", () => {
  assert.equal(levelInteraction.compute(context("2026-11-24T14:20:00Z")).ok, false);
});
