import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { runRecipe } from "../strategy-lab/runner.ts";
import { sameBarPolicySummary, sameBarPolicyText, statLines } from "../strategy-lab/results-view.ts";
import { fromPersistedRun, toPersistedRun } from "../strategy-lab/persistence.ts";
import type { Recipe, RunResult, SourceBar } from "../strategy-lab/types.ts";

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
Object.assign(globalThis, { React: require("react") });
const jiti = createJiti(fileURLToPath(import.meta.url), {
  jsx: true,
  alias: { "@": fileURLToPath(new URL("../..", import.meta.url)) },
});
const { StrategyLabResults } = jiti("../../components/StrategyLabResults.tsx");

const MINUTE = 60_000;

function recipeFixture(): Recipe {
  return {
    schema: "mogmine.strategy-recipe.v1",
    id: "rcp-ambiguous-stop",
    version: 1,
    name: "Same-bar ambiguous stop check",
    playbookId: null,
    symbol: "MES",
    side: "long",
    window: { startEt: "09:30", endEt: "10:29" },
    trigger: { all: [{ skill: "sessionClock", out: "minutesFromRthOpen", op: "==", value: 30 }] },
    entry: { at: "trigger-close" },
    stop: { type: "points", points: 2 },
    target: { type: "rr", multiple: 2 },
    maxHoldMinutes: 60,
    flatAtEt: "15:59",
    sizing: { mode: "risk-r", riskR: 0.25 },
    account: { accountId: null },
    slippageTicks: { stop: 1, market: 1 },
    dedupe: { maxPerSession: 1, cooldownMinutes: 30, oneAtATime: true },
    sliceBy: [{ skill: "sessionClock", out: "todBucket" }],
    measure: {},
  };
}

function sessionBars(date: string, exitKind: "ambiguous-stop" | "target"): SourceBar[] {
  // 09:30 ET (EST = UTC-5) -> 14:30 UTC; trigger bar 09:59 ET (14:59 UTC) closes at 10:00 ET (30m after open).
  const openUtc = Date.parse(`${date}T14:30:00Z`);
  const bars: SourceBar[] = [];
  for (let m = 0; m < 40; m += 1) {
    const time = openUtc + m * MINUTE;
    if (m === 30) {
      // Bar right after trigger: hits both 5998 stop and 6004 target for ambiguous-stop, or target only.
      bars.push(exitKind === "ambiguous-stop"
        ? { time, open: 6000, high: 6006, low: 5996, close: 6002, volume: 1000 }
        : { time, open: 6000, high: 6005, low: 5999.5, close: 6004, volume: 1000 });
    } else {
      bars.push({ time, open: 6000, high: 6000.5, low: 5999.5, close: 6000, volume: 1000 });
    }
  }
  return bars;
}

test("RM-J5: runRecipe records conservative-stop sameBarPolicy and exact ambiguousStopCount", () => {
  const recipe = recipeFixture();
  const series = buildBarSeries("MES", [
    ...sessionBars("2026-11-23", "ambiguous-stop"),
    ...sessionBars("2026-11-24", "target"),
    ...sessionBars("2026-11-25", "ambiguous-stop"),
  ]);

  const result = runRecipe(recipe, series, { rSizeUsd: 300, rSizeSource: "default" });
  assert.equal(result.matches.length, 3);
  assert.equal(result.stats.exits["ambiguous-stop"], 2);
  assert.equal(result.stats.exits.target, 1);
  assert.equal(result.data.sameBarPolicy, "conservative-stop");
  assert.equal(result.data.ambiguousStopCount, 2);

  // Ambiguous same-bar hits count conservatively as stop (stop price 5998 - 1 tick slippage = 5997.75 -> -2.25 pts).
  const ambMatches = result.matches.filter((m) => m.outcome.exitReason === "ambiguous-stop");
  assert.equal(ambMatches.length, 2);
  for (const m of ambMatches) {
    assert.equal(m.outcome.pnlPoints, -2.25);
    assert.equal(m.outcome.minutesToTarget, null);
  }

  assert.equal(sameBarPolicyText(result), "Same-bar rule: stop-first (conservative) · 2 ambiguous-stop");
  assert.deepEqual(sameBarPolicySummary(result), {
    policy: "conservative-stop",
    ambiguousStopCount: 2,
    text: "Same-bar rule: stop-first (conservative) · 2 ambiguous-stop",
  });

  // Persistence preserves the new run metadata fields cleanly.
  const persisted = toPersistedRun(result, { id: "run-amb-1", createdAt: Date.parse("2026-11-25T18:00:00Z") });
  assert.ok(persisted);
  const restored = fromPersistedRun(persisted);
  assert.equal(restored?.summary.data.sameBarPolicy, "conservative-stop");
  assert.equal(restored?.summary.data.ambiguousStopCount, 2);
});

test("RM-J5: legacy runs without sameBarPolicy/ambiguousStopCount fall back to stats.exits cleanly", () => {
  const legacy: Pick<RunResult, "data" | "stats"> = {
    data: {
      sessionsRequested: 5,
      sessionsUsed: ["2026-11-23"],
      excluded: [],
      barsMissing: 0,
      volumeMissing: 0,
      rSize: { usd: 300, source: "default" },
    },
    stats: {
      n: 3, wins: 2, losses: 1, scratches: 0, winRate: 2 / 3, winRate95: [0.2, 0.94],
      avgR: 0.1, medianR: 0.2, totalR: 0.3, avgPoints: 1, medianPoints: 2, profitFactor: null,
      exits: { target: 2, "ambiguous-stop": 1 },
      mfePoints: { p25: 1, p50: 2, p75: 3 }, maePoints: { p25: 0.5, p50: 1, p75: 1.5 },
      mfeR: { p25: 0.1, p50: 0.2, p75: 0.3 }, maeR: { p25: 0.05, p50: 0.1, p75: 0.15 },
      medianMinutesToTarget: 5,
    },
  };
  assert.equal(sameBarPolicyText(legacy), "Same-bar rule: stop-first (conservative) · 1 ambiguous-stop");
  assert.ok(statLines(legacy.stats).some((line) => line.includes("amb 1")));
});

test("RM-J5: StrategyLabResults renders the same-bar policy, ambiguous-stop count, and hypothetical badge", () => {
  const recipe = recipeFixture();
  const series = buildBarSeries("MES", [
    ...sessionBars("2026-11-23", "ambiguous-stop"),
    ...sessionBars("2026-11-24", "target"),
  ]);
  const result = runRecipe(recipe, series, { rSizeUsd: 300, rSizeSource: "account", accountName: "SIM Eval 50K" });

  const markup = renderToStaticMarkup(createElement(StrategyLabResults, {
    result,
    title: recipe.name,
    accountName: "SIM Eval 50K",
    shield: false,
    slippageTicks: recipe.slippageTicks,
  }));

  assert.match(markup, /Hypothetical/);
  assert.match(markup, /Slippage: 1 ticks stop · 1 ticks market/);
  assert.match(markup, /Same-bar rule: stop-first \(conservative\) · 1 ambiguous-stop/);
});
