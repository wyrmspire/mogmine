// Nerd Out 2 finding 2-2: a required input that is unavailable keeps its failure reason
// instead of becoming a bare null. readOutput keeps returning the same value; the new
// readOutputWithReason carries the reason and detail, and the real-trades overlay row
// says why a condition or slice feature has no value. Synthetic fixtures only.
import test from "node:test";
import assert from "node:assert/strict";
import type { TradeRecord } from "../trades.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { validateRecipe } from "../strategy-lab/recipe.ts";
import { readOutput, readOutputWithReason, readSkill } from "../strategy-lab/runner.ts";
import { overlayRecipe } from "../strategy-lab/overlay.ts";
import type { SkillContext, SourceBar } from "../strategy-lab/types.ts";

const MINUTE = 60_000;
const SESSION = "2026-07-14";

function previousDay(date: string): string {
  return new Date(Date.parse(date + "T12:00:00Z") - 86_400_000).toISOString().slice(0, 10);
}

function sessionBars(date: string, price: number): SourceBar[] {
  const start = Date.parse(previousDay(date) + "T22:00:00Z");
  const bars: SourceBar[] = [];
  for (let k = 0; k < 1380; k += 1) {
    bars.push({ time: start + k * MINUTE, open: price, high: price, low: price, close: price, volume: 1000 });
  }
  return bars;
}

const series = buildBarSeries("MES", sessionBars(SESSION, 5000));

function ctxAt(i: number): SkillContext {
  return {
    series, i, params: {}, spec: { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 }, rSizeUsd: 300,
    levels: { asOf: series.time[i], levels: [], byKey: new Map() },
  };
}

const LAST = series.time.length - 1;
// One session has no baseline, so RVOL skips.
const RVOL = { skill: "rvol", params: { windowMinutes: 5, sessions: 10 }, out: "rvol" };

test("a skipped skill keeps its reason and detail; readOutput still returns null", () => {
  const direct = readSkill(RVOL.skill, RVOL.params, ctxAt(LAST));
  assert.equal(direct.ok, false);
  const read = readOutputWithReason(RVOL, ctxAt(LAST));
  assert.equal(read.value, null);
  assert.ok(read.unavailable, "the skip is named");
  if (!direct.ok) {
    assert.equal(read.unavailable?.reason, direct.reason);
    assert.equal(read.unavailable?.detail, direct.detail);
  }
  assert.equal(readOutput(RVOL, ctxAt(LAST)), null);
});

test("an unknown skill and a missing output are named, not silent nulls", () => {
  const unknown = readOutputWithReason({ skill: "noSuchSkill", out: "x" }, ctxAt(LAST));
  assert.equal(unknown.value, null);
  assert.equal(unknown.unavailable?.reason, "bad-params");
  assert.match(unknown.unavailable?.detail ?? "", /noSuchSkill/);

  const missing = readOutputWithReason({ skill: "sessionClock", out: "noSuchOutput" }, ctxAt(LAST));
  assert.equal(missing.value, null);
  assert.equal(missing.unavailable?.reason, "missing-output");
  assert.match(missing.unavailable?.detail ?? "", /noSuchOutput/);
});

test("a produced value carries no unavailable reason, and matches readOutput", () => {
  const ref = { skill: "sessionClock", out: "minutesFromRthOpen" };
  const read = readOutputWithReason(ref, ctxAt(LAST));
  assert.equal(read.unavailable, null);
  assert.equal(read.value, readOutput(ref, ctxAt(LAST)));
  assert.notEqual(read.value, null);
});

const RECIPE_INPUT = {
  schema: "mogmine.strategy-recipe.v1",
  id: "rcp-open-long", version: 1, name: "Early open long",
  playbookId: "pb-open",
  symbol: "MES", side: "long",
  window: { startEt: "09:30", endEt: "10:29" },
  trigger: { all: [
    { skill: "sessionClock", out: "minutesFromRthOpen", op: "<=", value: 20 },
    { skill: "rvol", params: { windowMinutes: 5, sessions: 10 }, out: "rvol", op: ">=", value: 1 },
  ] },
  entry: { at: "trigger-close" },
  stop: { type: "points", points: 4 },
  target: { type: "rr", multiple: 2 },
  maxHoldMinutes: 60, flatAtEt: "16:59",
  sizing: { mode: "risk-r", riskR: 0.25 },
  account: { accountId: null },
  slippageTicks: { stop: 1, market: 1 },
  dedupe: { maxPerSession: 1, cooldownMinutes: 30, oneAtATime: true },
  sliceBy: [{ skill: "sessionClock", out: "todBucket" }, { skill: "rvol", params: { windowMinutes: 5, sessions: 10 }, out: "rvol" }],
  measure: {},
};

function trade(id: string): TradeRecord {
  return {
    user_id: "owner", account_id: null, symbol: "MES", yahoo_ticker: "MES=F",
    direction: "LONG", trade_style: "scalp", status: "closed",
    entry_time: SESSION + "T13:45:00.000Z", exit_time: SESSION + "T14:05:00.000Z",
    entry_price: 5000, exit_price: 5010, quantity: 1,
    stop_loss_price: 4996, initial_stop_price: 4996, initial_stop_set_at: null,
    planned_target_price: null, key_level_price: null,
    note: "", review_status: "unreviewed", playbook_id: "pb-open",
    quick_tags: [], checklist_state: [], pre_trade_thesis: "", management_notes: "", post_exit_notes: "",
    flagged: false, take_again: null, take_again_at: null, is_sample: false, sparkline: [],
    exit_reason: null, id,
  } as unknown as TradeRecord;
}

test("overlay rows say why a condition or slice feature has no value; actual and features stay as before", () => {
  const checked = validateRecipe(RECIPE_INPUT);
  assert.ok(checked.ok, checked.ok ? "" : JSON.stringify(checked.errors));
  if (!checked.ok) return;
  const summary = overlayRecipe({ recipe: checked.recipe, series, trades: [trade("A")], rSize: { usd: 250, source: "default" } });
  assert.equal(summary.rows.length, 1);
  const row = summary.rows[0];

  const clock = row.conditions.find((c) => c.path === "trigger.all[0]");
  assert.deepEqual(clock, { path: "trigger.all[0]", passed: true, actual: 15 }, "a read value is unchanged and carries no reason");

  const rvol = row.conditions.find((c) => c.path === "trigger.all[1]");
  assert.ok(rvol);
  assert.equal(rvol?.actual, null, "actual stays null, as before");
  assert.equal(rvol?.passed, false);
  assert.ok(rvol?.unavailable, "the skipped condition names its reason");
  assert.ok((rvol?.unavailable?.detail ?? "").length > 0);

  const rvolKeys = Object.keys(row.features).filter((k) => k.includes("rvol"));
  assert.equal(rvolKeys.length, 1);
  assert.equal(row.features[rvolKeys[0]], null);
  assert.deepEqual(row.unavailableFeatures?.[rvolKeys[0]], rvol?.unavailable);
  const clockKeys = Object.keys(row.features).filter((k) => !k.includes("rvol"));
  for (const k of clockKeys) assert.equal(row.unavailableFeatures?.[k], undefined);
});

test("an overlay whose every read succeeds has no unavailableFeatures field", () => {
  const checked = validateRecipe({ ...RECIPE_INPUT,
    trigger: { all: [{ skill: "sessionClock", out: "minutesFromRthOpen", op: "<=", value: 20 }] },
    sliceBy: [{ skill: "sessionClock", out: "todBucket" }] });
  assert.ok(checked.ok);
  if (!checked.ok) return;
  const summary = overlayRecipe({ recipe: checked.recipe, series, trades: [trade("A")], rSize: { usd: 250, source: "default" } });
  assert.equal(summary.rows.length, 1);
  assert.equal(Object.hasOwn(summary.rows[0], "unavailableFeatures"), false);
  for (const c of summary.rows[0].conditions) assert.equal(Object.hasOwn(c, "unavailable"), false);
});
