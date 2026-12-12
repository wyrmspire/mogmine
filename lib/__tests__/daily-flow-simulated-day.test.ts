import assert from "node:assert/strict";
import test from "node:test";
import { buildPremarketContextBundle } from "../daily-flow/premarket-context.ts";
import { buildEodReviewSummary } from "../daily-flow/eod-review-summary.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import type { SkillContext, SourceBar } from "../strategy-lab/types.ts";

const LEVELSET_ID = "2026-11-24-levelset5-fe89c071931b";

function makeSimulatedSeries(startIso: string, closes: number[]) {
  const startMs = Date.parse(startIso);
  const bars: SourceBar[] = closes.map((c, i) => ({
    time: startMs + i * 60_000,
    open: c,
    high: c + 0.5,
    low: c - 0.5,
    close: c,
    volume: 100,
  }));
  return buildBarSeries("ES", bars);
}

test("supervised simulated day: plan -> observe -> trade capture -> review -> coach", () => {
  // 15 one-minute bars (three 5m bars) starting 14:30 UTC on 2026-11-24,
  // well after cutoff_as_of (2026-11-24T00:00:00Z)
  const closes = Array.from({ length: 15 }, (_, idx) => 5980 + idx * 0.25);
  const series = makeSimulatedSeries("2026-11-24T14:30:00Z", closes);

  const interactionContext: SkillContext = {
    series,
    i: 14,
    spec: { symbol: "ES", tickSize: 0.25, pointValueUsd: 50 },
    rSizeUsd: 0,
    levels: { asOf: Date.parse("2026-11-24T14:45:00Z"), levels: [], byKey: new Map() },
    params: { bridgeLevelsetId: LEVELSET_ID, level: "onh" },
  };

  // 1. Plan + Observe: Premarket context bundle
  const premarket = buildPremarketContextBundle({
    bridgeLevelsetId: LEVELSET_ID,
    findingsStatus: "all",
    findingsLimit: 3,
    interactionContext,
  });

  assert.equal(premarket.mode, "simulated");
  assert.equal(premarket.sessionDate, "2026-11-24");
  assert.ok(premarket.canonicalLevels.length > 0);
  assert.ok(premarket.adrZones.length > 0);
  assert.equal(premarket.findings.returned, 3);
  assert.ok(premarket.interaction !== null);
  assert.ok(premarket.summaryLines.length >= 4);

  // 2. Trade capture + Review + Coach: EOD review summary
  const eod = buildEodReviewSummary({
    premarket,
    trades: [
      {
        id: "sim-trade-1",
        symbol: "ES",
        side: "long",
        entryPrice: 5982.0,
        exitPrice: 5986.0,
        stopPrice: 5980.0,
        netR: 2.0,
        levelKey: "onh",
        note: "Simulated breakout hold above ONH",
      },
    ],
    coachNotes: ["Respect ADR proximity band on afternoon extension."],
  });

  assert.equal(eod.mode, "simulated");
  assert.equal(eod.sessionDate, "2026-11-24");
  assert.equal(eod.tradesCount, 1);
  assert.equal(eod.wins, 1);
  assert.equal(eod.losses, 0);
  assert.equal(eod.totalNetR, 2.0);
  assert.equal(eod.findingsReferenced.length, 3);
  assert.ok(eod.coachingPrompts.some((p) => p.includes("ADR proximity")));
  assert.ok(eod.summaryMarkdown.includes("EOD Simulated Review"));
});
