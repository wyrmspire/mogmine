import test from "node:test";
import assert from "node:assert/strict";
import { buildAtlasPremarketPlan } from "../daily-flow/atlas-premarket.ts";
import { riskMultiple } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import type { Playbook } from "../playbooks.ts";
import { binderView } from "../playbook-binder.ts";
import { playbookCardData } from "../playbook-card.ts";
import {
  DRILL_HIDDEN,
  isMiss,
  takeVsPass,
  warmupDeck,
  type DrillRecord,
} from "../drills.ts";
import { ROOM_BLOCK_GALLERY } from "../teaching/gallery.ts";
import { validateTeachingArtifact } from "../teaching/validate.ts";

// Session 5 (GPT one-week guide, adopted 2026-12-18): one complete
// synthetic plan -> trade -> review -> practice -> lesson loop,
// exercised end to end through the existing Mine modules only.
// Everything here is synthetic/fixture data: the frozen DEV atlas
// map is the plan source, the trade is invented at Chris's average
// scale (15pt stop / 20pt target), and no journal, account, or
// production store is touched. Evidence level: tests run.

const ARTIFACT = "atlas-2026-06-16-morning_0630";

const book: Playbook = {
  id: "s5-loop",
  user_id: "owner",
  name: "S5 LOOP",
  default_style: "scalp",
  archived: false,
  checklist_rules: [
    { id: "a", label: "Bias set" },
    { id: "b", label: "Stop placed" },
  ],
} as Playbook;

test("S5 loop: plan -> trade -> review -> practice -> lesson, all receipts agree", () => {
  // 1. PLAN — the Session 3 frozen Bridge atlas map, consumed in Mine.
  const plan = buildAtlasPremarketPlan(ARTIFACT);
  assert.equal(plan.mode, "simulated");
  assert.equal(plan.cantTell, null);
  assert.equal(plan.allKnownByGate, true);
  assert.ok(plan.firstObstacleAbove, "plan names a first obstacle above");
  assert.ok(plan.firstObstacleBelow, "plan names a first obstacle below");
  const obstacleR =
    (plan.firstObstacleAbove!.low - plan.referencePrice) / 15;
  assert.ok(obstacleR > 0, "first-obstacle distance is ahead of the reference");

  // 2. TRADE — one synthetic hypothetical at the plan reference,
  //    15pt stop / 20pt target (Chris's average trade scale).
  const entry = plan.referencePrice;
  const entryMs = Date.parse("2026-06-16T14:30:00Z");
  const trade = {
    id: "s5-synthetic-1",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    status: "closed",
    is_sample: false,
    playbook_id: "s5-loop",
    entry_time: new Date(entryMs).toISOString(),
    exit_time: new Date(entryMs + 300_000).toISOString(),
    entry_price: entry,
    exit_price: entry + 20,
    stop_loss_price: entry - 15,
    quick_tags: [],
    take_again: null,
    checklist_state: [
      { id: "a", label: "Bias set", checked: true },
      { id: "b", label: "Stop placed", checked: true },
    ],
  } as unknown as TradeRecord;
  // Geometry the review will show: +20 against a 15pt stop = +1.33R.
  assert.ok(Math.abs((riskMultiple(trade) ?? 0) - 20 / 15) < 1e-9);

  // 3. REVIEW — the same trade lands on its Binder card, honestly
  //    labelled below the rate minimum instead of inventing rates.
  const now = entryMs + 8 * 86_400_000; // 8 days later: drill-eligible age
  const card = playbookCardData(book, [trade], [], now);
  assert.equal(card.stats.trades, 1);
  const view = binderView([book], [trade], [], now);
  assert.deepEqual(view.cards.map((c) => c.playbook_id), ["s5-loop"]);

  // 4. PRACTICE — blind deck serves the trade with outcomes hidden;
  //    the answer is recorded before any reveal is consulted.
  const deck = warmupDeck([trade], now, () => true, 7, 5);
  assert.deepEqual(deck.trade_ids, ["s5-synthetic-1"]);
  const record: DrillRecord = {
    id: "s5-drill-1",
    user_id: "owner",
    trade_id: trade.id,
    kind: "take_it",
    answer: "take",
    answered_at: new Date(now).toISOString(),
    hidden: DRILL_HIDDEN,
  };
  assert.ok(record.hidden.includes("result"), "blind card hid the result");
  // Reveal: taking a +1.33R trade is not a miss, and the take-vs-pass
  // tally counts exactly this one answered rep.
  assert.equal(isMiss("take", trade), false);
  const tvp = takeVsPass([record], [trade]);
  assert.equal(tvp.take.n, 1);

  // 4b. A rep with no saved bars is skipped and counted, never
  //     credited: the deck is empty and the skip reason is named.
  const noBars = warmupDeck([trade], now, () => false, 7, 5);
  assert.deepEqual(noBars.trade_ids, []);
  assert.equal(noBars.skipped.no_bars, 1);

  // 5. LESSON — the loop's takeaway is filed as a teaching artifact
  //    through the existing contract validator: first-obstacle R is
  //    the headline, not the distant target.
  const lesson = JSON.parse(JSON.stringify(ROOM_BLOCK_GALLERY));
  lesson.id = "s5-loop-lesson-first-obstacle";
  lesson.title = "S5 loop lesson: first obstacle before target";
  lesson.summary =
    `Synthetic loop on ${plan.session}: reference ${entry.toFixed(2)}, ` +
    `first obstacle above at ${plan.firstObstacleAbove!.low.toFixed(2)} ` +
    `(${obstacleR.toFixed(2)}R at a 15pt stop) vs a 20pt target (1.33R). ` +
    "The obstacle is the headline; the target is what remains if it clears.";
  const validated = validateTeachingArtifact(lesson);
  assert.equal(validated.ok, true, validated.ok ? "" : JSON.stringify(validated.errors));
});
