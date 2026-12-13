import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { levelInteraction } from "../strategy-lab/skills/interaction.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { executeSkills } from "../strategy-lab/execute.ts";
import { listSkills } from "../strategy-lab/registry.ts";
import { computeAdrBands } from "../levels.ts";
import { snapToTick, specFor, toTicks } from "../trades.ts";
import type { SkillContext, SourceBar } from "../strategy-lab/types.ts";

const start = Date.parse("2026-11-24T15:00:00Z");
const shapes = [
  { open: 99, high: 100, low: 98, close: 99.5 },
  { open: 100, high: 100.5, low: 99, close: 99.5 },
  { open: 99.25, high: 101, low: 99, close: 100.75 },
];
function source(): SourceBar[] {
  return shapes.flatMap((shape, j) => Array.from({ length: 5 }, (_, m) => ({
    ...shape, time: start + (j * 5 + m) * 60_000, volume: 10,
  })));
}
function context(bars = source()): SkillContext {
  const series = buildBarSeries("MES", bars);
  const level = { key: "pdh_globex" as const, value: 100, availableAt: start, approx: true };
  return { series, i: series.time.length - 1, params: { level: "pdh_globex" },
    spec: { symbol: "MES", tickSize: .25, pointValueUsd: 5 }, rSizeUsd: 0,
    levels: { asOf: start + 900_000, levels: [level], byKey: new Map([["pdh_globex", level]]) } };
}

test("three closed bars describe exact line touch, shape and signed progress without risk inputs", () => {
  const result = levelInteraction.compute(context());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.values.latestTouch, true);
  assert.equal(result.values.latestClose, "above");
  assert.equal(result.values.engulfingBody, true);
  assert.equal(result.values.candleRelation, "outside");
  assert.equal(result.values.closeMoveTicks, 5);
  assert.equal(result.values.netCloseTicks, 5);
  assert.equal(result.values.levelApproximate, true);
  assert.equal(result.values.knownAt, start + 900_000);
  assert.equal(result.values.latestVolume, 50);
});

test("missing interval, unavailable or late-born level and off-grid prices withhold facts", () => {
  assert.equal(levelInteraction.compute(context(source().filter((_, i) => i !== 6))).ok, false);
  const ctx = context();
  ctx.levels = { asOf: start + 900_000, levels: [], byKey: new Map() };
  assert.deepEqual(levelInteraction.preflight(ctx), { ok: false, reason: "no-level", detail: "pdh_globex is unavailable; no level is inferred." });
  const late = context();
  late.levels = { ...late.levels, byKey: new Map([["pdh_globex", { key: "pdh_globex", value: 100, availableAt: start + 1 }]]) };
  assert.equal(levelInteraction.compute(late).ok, false);
  const offGrid = source(); offGrid[3].close = 99.6;
  assert.equal(levelInteraction.compute(context(offGrid)).ok, false);
});

test("missing volume retains price facts and a gap across a line is not touch", () => {
  const bars = source(); bars[14].volume = 0;
  const result = levelInteraction.compute(context(bars));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.values.latestVolume, null);
  assert.equal(result.values.missingVolumeBars, 1);
  assert.equal(result.values.engulfingBody, true);
  const gap = source().map((b, i) => i >= 10 ? { ...b, open: 101, low: 101, high: 102, close: 102 } : b);
  const crossed = levelInteraction.compute(context(gap));
  assert.equal(crossed.ok, true);
  if (crossed.ok) { assert.equal(crossed.values.latestTouch, false); assert.equal(crossed.values.latestClose, "above"); }
});

test("existing API registry exposes the skill and appended future bars cannot change it", () => {
  assert.ok(listSkills().some((meta) => meta.id === "levelInteraction"));
  // RTH open exists before the observation window, through the ordinary API level resolver.
  const bars = Array.from({ length: 30 }, (_, i) => ({ time: Date.parse("2026-11-24T14:30:00Z") + i * 60_000,
    open: 100, high: 101, low: 99, close: 100, volume: 5 }));
  const input = { bars, at: "2026-11-24T15:00:00Z", skillRefs: ["levelInteraction@1"], params: { "levelInteraction@1": { level: "rth_open" } } };
  const before = executeSkills(input);
  assert.equal(before.ok, true);
  if (before.ok) assert.equal(before.results[0].status, "ok");
  assert.deepEqual(executeSkills({ ...input, bars: [...bars, { ...bars[0], time: Date.parse(input.at), high: 999 }] }), before);
});

test("adopted facts match pinned Bridge observer on identical five-minute inputs", { skip: !process.env.MOGBRIDGE_REFERENCE_ROOT }, async () => {
  const reference = await import(pathToFileURL(resolve(process.env.MOGBRIDGE_REFERENCE_ROOT!, "lib/level-interactions/index.ts")).href);
  const bridge = reference.observeLevelInteractions({ zone: { id: "pdh_globex", label: "PDH", low: 100, high: 100, tickSize: .25 },
    bars: shapes.map((shape, i) => ({ ...shape, time: start + i * 300_000, volume: 50 })), barMinutes: 5 });
  const result = levelInteraction.compute(context());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  for (const [index, prefix] of ["first", "second", "latest"].entries()) {
    assert.equal(result.values[`${prefix}Touch`], bridge[index].touch);
    assert.equal(result.values[`${prefix}Close`], bridge[index].closeLocation);
  }
  assert.equal(result.values.engulfingBody, bridge[2].candle.engulfingBody);
  assert.equal(result.values.candleRelation, bridge[2].candle.relationToPrior);
  assert.equal(result.values.closeMoveTicks, bridge[2].effortProgress.closeMoveTicks);
  assert.equal(result.values.latestVolume, bridge[2].effortProgress.volume);
});

test("matched-input instrument and ADR14 executable boundary parity against pinned Bridge", { skip: !process.env.MOGBRIDGE_REFERENCE_ROOT }, async () => {
  const root = process.env.MOGBRIDGE_REFERENCE_ROOT!;
  const bridgeTrades = await import(pathToFileURL(resolve(root, "lib/trades.ts")).href);
  const bridgeLevels = await import(pathToFileURL(resolve(root, "lib/levels.ts")).href);
  for (const symbol of ["MES", "MNQ", "ES", "NQ", "UNKNOWN"]) {
    assert.deepEqual(specFor(symbol), bridgeTrades.specFor(symbol));
    for (const value of [7380.625, 7161.375, 100, 100.1, -0.125]) {
      assert.equal(snapToTick(value, symbol), bridgeTrades.snapToTick(value, symbol));
      assert.equal(toTicks(value, symbol), bridgeTrades.toTicks(value, symbol));
    }
  }
  // Identical full-precision range inputs; this does not certify source-session equivalence or ADR7 geometry.
  for (const range of [414.875, 414.876, 0]) {
    const current = computeAdrBands(7271, range, "MES");
    assert.deepEqual(current, bridgeLevels.computeAdrBands(7271, range, "MES"));
    assert.equal(current.find((row) => row.key === "adr_high")?.price, snapToTick(7271 + range / 2, "MES"));
  }
});

test("optional bridgeLevelsetId resolves canonical Bridge level while keeping the static levels as default", () => {
  const bridgeBars: SourceBar[] = [
    { open: 7312, high: 7314, low: 7311, close: 7313, volume: 10 },
    { open: 7313, high: 7314.5, low: 7312.5, close: 7313, volume: 10 },
    { open: 7312.75, high: 7315, low: 7312.5, close: 7314.5, volume: 10 },
  ].flatMap((shape, j) =>
    Array.from({ length: 5 }, (_, m) => ({
      ...shape,
      time: start + (j * 5 + m) * 60_000,
    })),
  );
  const series = buildBarSeries("MES", bridgeBars);
  const ctx: SkillContext = {
    series,
    i: series.time.length - 1,
    params: { level: "pdh", bridgeLevelsetId: "2026-11-24-levelset5-fe89c071931b" }, // artifact key, MogBridge namespace
    spec: { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 },
    rSizeUsd: 0,
    levels: { asOf: start + 900_000, levels: [], byKey: new Map() },
  };
  const result = levelInteraction.compute(ctx);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.values.levelPrice, 7313.5);
  assert.equal(result.values.levelApproximate, false);
  assert.equal(result.values.latestTouch, true);
  assert.equal(result.values.latestClose, "above");
});
