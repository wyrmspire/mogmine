import test from "node:test";
import assert from "node:assert/strict";
import { executeSkills } from "../strategy-lab/execute.ts";
import type { SourceBar } from "../strategy-lab/types.ts";
import type { PremarketContextBundle } from "../daily-flow/premarket-context.ts";
import {
  buildEodReviewSummary,
  type EodReviewSummary,
  type SimulatedTradeRecord,
} from "../daily-flow/eod-review-summary.ts";
import { SimulatedDailyFlowStore } from "../daily-flow/simulated-store.ts";

function makeRthBarsTouchingLevel(levelPrice: number): SourceBar[] {
  const start = Date.parse("2026-11-24T14:30:00Z");
  return Array.from({ length: 30 }, (_, i) => ({
    time: start + i * 60_000,
    open: levelPrice,
    high: levelPrice + 1,
    low: levelPrice - 1,
    close: levelPrice + 0.25,
    volume: 10,
  }));
}

test("supervised simulated day end-to-end through executeSkills and SimulatedDailyFlowStore", () => {
  const store = new SimulatedDailyFlowStore();
  const at = "2026-11-24T15:00:00Z";
  const bars = makeRthBarsTouchingLevel(100);

  // 1. premarketContext@1 via real Strategy Lab executor
  const premarketOutcome = executeSkills({
    skillRefs: ["premarketContext@1"],
    params: { "premarketContext@1": { findingsStatus: "all", findingsLimit: 3 } },
    bars,
    at,
  });
  assert.equal(premarketOutcome.ok, true);
  if (!premarketOutcome.ok) return;
  const premarketRun = premarketOutcome.results[0];
  assert.equal(premarketRun.status, "ok");
  if (premarketRun.status !== "ok" || !premarketRun.values) return;
  assert.equal(premarketRun.values.mode, "simulated");

  const bundle = JSON.parse(String(premarketRun.values.bundleJson)) as PremarketContextBundle;
  assert.equal(bundle.mode, "simulated");
  assert.ok(bundle.canonicalLevels.length > 0);
  assert.ok(bundle.adrZones.length > 0);
  assert.match(bundle.provenance.inputs_hash, /^[0-9a-f]{64}$/i);
  assert.match(bundle.provenance.params_hash, /^[0-9a-f]{64}$/i);
  assert.ok(bundle.findings.entries.length > 0);
  for (const entry of bundle.findings.entries) {
    assert.ok(typeof entry.id === "string" && entry.id.length > 0);
    assert.ok(typeof entry.title === "string" && entry.title.length > 0);
  }

  const storedPremarket = store.savePremarketBundle(bundle);
  assert.equal(storedPremarket.mode, "simulated");
  assert.equal(storedPremarket.isolatedFromLive, true);

  // 2. levelInteraction@1 contacting a canonical level via real Strategy Lab executor
  const interactionOutcome = executeSkills({
    skillRefs: ["levelInteraction@1"],
    params: { "levelInteraction@1": { level: "rth_open" } },
    bars,
    at,
  });
  assert.equal(interactionOutcome.ok, true);
  if (!interactionOutcome.ok) return;
  const interactionRun = interactionOutcome.results[0];
  assert.equal(interactionRun.status, "ok");
  if (interactionRun.status !== "ok" || !interactionRun.values) return;
  assert.equal(interactionRun.values.latestTouch, true);
  assert.equal(typeof interactionRun.values.latestClose, "string");
  assert.equal(typeof interactionRun.values.candleRelation, "string");

  // 3. Simulated trade capture
  const canonicalLevel = bundle.canonicalLevels[0];
  const simulatedTrade: SimulatedTradeRecord = {
    id: "sim-trade-001",
    symbol: "MES",
    side: "long",
    entryPrice: canonicalLevel.price,
    exitPrice: canonicalLevel.price + 4,
    stopPrice: canonicalLevel.price - 2,
    netR: 2,
    levelKey: canonicalLevel.key,
    note: "Simulated bounce off canonical level",
  };
  const storedTrade = store.captureSimulatedTrade(bundle.sessionDate, simulatedTrade);
  assert.equal(storedTrade.mode, "simulated");
  assert.equal(storedTrade.isolatedFromLive, true);
  assert.equal(storedTrade.trade.id, "sim-trade-001");

  // 4. eodReview@1 via real Strategy Lab executor + full EOD summary with captured trade
  const eodSkillOutcome = executeSkills({
    skillRefs: ["eodReview@1"],
    params: { "eodReview@1": { findingsStatus: "all", findingsLimit: 3 } },
    bars,
    at,
  });
  assert.equal(eodSkillOutcome.ok, true);
  if (!eodSkillOutcome.ok) return;
  const eodSkillRun = eodSkillOutcome.results[0];
  assert.equal(eodSkillRun.status, "ok");
  if (eodSkillRun.status !== "ok" || !eodSkillRun.values) return;
  assert.equal(eodSkillRun.values.mode, "simulated");
  const skillEodSummary = JSON.parse(String(eodSkillRun.values.summaryJson)) as EodReviewSummary;
  assert.equal(skillEodSummary.mode, "simulated");

  const eodSummary = buildEodReviewSummary({
    premarket: { ...bundle, interaction: { ok: true, values: interactionRun.values } },
    trades: store.listSimulatedTrades(bundle.sessionDate).map((t) => t.trade),
    coachNotes: ["Respect canonical level reaction before entry."],
  });
  assert.equal(eodSummary.mode, "simulated");
  assert.equal(eodSummary.tradesCount, 1);
  assert.equal(eodSummary.wins, 1);
  assert.equal(eodSummary.totalNetR, 2);
  assert.ok(eodSummary.summaryMarkdown.includes("Mode: simulated"));

  const storedEod = store.saveEodReview(eodSummary);
  assert.equal(storedEod.mode, "simulated");
  assert.equal(storedEod.isolatedFromLive, true);

  // 5. SimulatedDailyFlowStore round-trip verification
  const snapshot = store.getSessionSnapshot(bundle.sessionDate);
  assert.ok(snapshot !== null);
  if (!snapshot) return;
  assert.equal(snapshot.mode, "simulated");
  assert.equal(snapshot.isolatedFromLive, true);
  assert.equal(snapshot.premarket?.bundle.provenance.inputs_hash, bundle.provenance.inputs_hash);
  assert.equal(snapshot.premarket?.bundle.provenance.params_hash, bundle.provenance.params_hash);
  assert.equal(snapshot.trades.length, 1);
  assert.equal(snapshot.trades[0].trade.id, "sim-trade-001");
  assert.equal(snapshot.eodReview?.review.totalNetR, 2);
});

test("SimulatedDailyFlowStore enforces simulated isolation and forbids historical backfill", () => {
  const store = new SimulatedDailyFlowStore();
  assert.equal(store.mode, "simulated");
  assert.equal(store.isolatedFromLive, true);
  assert.equal(store.allowHistoricalBackfill, false);

  const trade: SimulatedTradeRecord = {
    id: "sim-guard-1",
    symbol: "MES",
    side: "long",
    entryPrice: 6000,
    exitPrice: 6002,
    stopPrice: 5998,
    netR: 1,
  };

  assert.throws(
    () => store.captureSimulatedTrade("2026-12-12", trade, { mode: "live" }),
    /mode must be "simulated"/,
  );
  assert.throws(
    () => store.captureSimulatedTrade("2026-12-12", trade, { isLive: true }),
    /live-trading records are forbidden/,
  );
  assert.throws(
    () => store.captureSimulatedTrade("2026-12-12", trade, { isBackfill: true }),
    /historical backfill is forbidden/,
  );

  store.captureSimulatedTrade("2026-12-12", trade);
  assert.throws(
    () => store.captureSimulatedTrade("2026-12-11", { ...trade, id: "sim-guard-2" }),
    /historical backfill forbidden/,
  );
});
