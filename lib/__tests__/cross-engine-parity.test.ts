// Cross-engine synthetic parity: MogMine measureBracket vs MogMech replay.
//
// BOARD five-batch lane #3 (TEST), claimed 2026-12-17 in MogSort.
// Synthetic bars only, at Chris's average trade scale (entry 6000,
// stop 15pt, target 20pt, qty 4 so 15pt x $5 x 4 = $300 = 1R).
// Costs are aligned to zero on purpose (Mine slippage 0 ticks, Mech
// cost_pts=0 named sensitivity tier) so what remains is fill policy.
// Production defaults differ and are NOT changed here: Mine defaults
// to 1 tick stop/market slippage, Mech charges 0.744pt house friction.
//
// This file runs the Mine side live and pins the MogMech side as
// recorded from tests/test_cross_engine_parity.py in MogMech (same
// cases, same bars after the entry). The Mech test pins the Mine side
// the same way, so a policy change in either engine breaks a test in
// its own repo and names the other engine.
//
// Alignment: Mine anchors on the trigger bar close (6000) and never
// measures that bar; Mech market entry fills at the open of the first
// bar handed in (6000) and checks that fill bar in full, so the fill
// bar handed to Mech is narrow (5999-6001) and touches nothing.
// Mine maxHoldMinutes=3 and Mech max_hold_bars=4 (fill bar counts)
// exit on the same bar.
//
// Agreements (gross points, zero aligned cost): target-through +20,
// stop-touch -15, both-in-one-bar -15, time exit +5, short
// target-through +20. Named differences, pinned not fixed:
// target touch-only is a Mine target (+20) but Mech needs strict
// trade-through and time-exits (+5); a gap through the stop exits
// Mine at the stop (-15) but Mech at the worse open (-20);
// both-in-one-bar is labelled ambiguous-stop here, stop in Mech.
// No market data, no cohort, no outcome read, no edge claim.

import test from "node:test";
import assert from "node:assert/strict";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { measureBracket, type Bracket } from "../strategy-lab/skills/measure.ts";

const BAR_MS = 60_000;
const T0 = Date.parse("2026-08-03T14:00:00Z"); // synthetic, pre-holdout
const SPEC = { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 };
type Row = [open: number, high: number, low: number, close: number];
const TRIGGER: Row = [6000, 6001, 5999, 6000];

const LONG: Bracket = {
  side: "long", stop: 5985, target: 6020, qty: 4,
  stopSlippageTicks: 0, marketSlippageTicks: 0,
  maxHoldMinutes: 3, flatMinuteEt: 1019,
};

// case -> post-entry bars, mine exitReason, mine pnlPoints,
//         mech outcome, mech gross points (pinned from MogMech)
const CASES: Record<string, { post: Row[]; reason: string; points: number; mech: string; mechPoints: number }> = {
  target_through: {
    post: [[6005, 6020.25, 6004, 6018], [6018, 6019, 6010, 6015], [6015, 6016, 6010, 6012]],
    reason: "target", points: 20, mech: "target", mechPoints: 20,
  },
  target_touch_only: {
    post: [[6005, 6020, 6004, 6010], [6010, 6012, 6005, 6008], [6008, 6010, 6002, 6005]],
    reason: "target", points: 20, mech: "time", mechPoints: 5,
  },
  stop_touch: {
    post: [[5995, 5998, 5985, 5990], [5990, 5992, 5988, 5991], [5991, 5993, 5989, 5992]],
    reason: "stop", points: -15, mech: "stop", mechPoints: -15,
  },
  both_same_bar: {
    post: [[6000, 6021, 5984, 6000], [6000, 6002, 5998, 6001], [6001, 6003, 5999, 6002]],
    reason: "ambiguous-stop", points: -15, mech: "stop", mechPoints: -15,
  },
  gap_through_stop: {
    post: [[5980, 5982, 5979, 5981], [5981, 5983, 5980, 5982], [5982, 5984, 5981, 5983]],
    reason: "stop", points: -15, mech: "stop_gap", mechPoints: -20,
  },
  time_exit: {
    post: [[6002, 6004, 6000, 6003], [6003, 6006, 6001, 6004], [6004, 6007, 6002, 6005]],
    reason: "time", points: 5, mech: "time", mechPoints: 5,
  },
};

function runMine(post: Row[], bracket: Bracket) {
  const series = buildBarSeries("MES", [TRIGGER, ...post].map(([open, high, low, close], n) => ({
    time: T0 + n * BAR_MS, open, high, low, close, volume: 1000,
  })));
  const result = measureBracket(series, 0, bracket, SPEC, 300);
  if (!result.ok) assert.fail(result.detail);
  return result.outcome;
}

test("cross-engine parity: Mine side of the six long cases", () => {
  for (const [name, c] of Object.entries(CASES)) {
    const outcome = runMine(c.post, LONG);
    assert.equal(outcome.exitReason, c.reason, name);
    assert.equal(outcome.pnlPoints, c.points, name);
  }
});

test("cross-engine parity: only the two named cases diverge from Mech points", () => {
  const divergent = Object.entries(CASES)
    .filter(([, c]) => c.points !== c.mechPoints)
    .map(([name]) => name)
    .sort();
  assert.deepEqual(divergent, ["gap_through_stop", "target_touch_only"]);
});

test("cross-engine parity: short target-through agrees at +20", () => {
  const short: Bracket = { ...LONG, side: "short", stop: 6015, target: 5980 };
  const outcome = runMine(
    [[5995, 5996, 5979.75, 5982], [5982, 5985, 5980, 5983], [5983, 5986, 5981, 5984]],
    short,
  );
  assert.equal(outcome.exitReason, "target");
  assert.equal(outcome.pnlPoints, 20);
  assert.equal(outcome.pnlUsd, 400); // 20pt x $5 x 4 contracts
});
