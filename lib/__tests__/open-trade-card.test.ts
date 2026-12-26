import test from "node:test";
import assert from "node:assert/strict";
import { levelLines } from "../chart-levels.ts";
import type { LineSource } from "../chart-levels.ts";
import { openTradeCard, planAtEntry } from "../open-trade-card.ts";
import type { PlanningSession } from "../plans.ts";
import { NO_SETUP_ID } from "../playbooks.ts";
import { normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";

// Every trade, plan and price here is invented.
const ENTRY = "2026-11-12T15:34:00Z";
const trade = (over: Partial<TradeRecord> = {}) => normalizeTrade({
  id: "invented", symbol: "MES", direction: "LONG", entry_time: ENTRY, entry_price: 7600, quantity: 1,
  exit_time: null, exit_price: null, status: "open", ...over,
} as TradeRecord);
const plan = (over: Partial<PlanningSession> = {}) => ({
  id: "pm", user_id: "demo", session_date: "2026-11-12", symbol: "MES", name: "Morning", preset: "pre_market",
  anchor_time_utc: null, created_at: "2026-11-12T13:00:00Z", updated_at: "2026-11-12T13:00:00Z",
  observations: "", watch_playbook_ids: [], levels: [], revisions: [], ...over,
}) as PlanningSession;
const level = (key: string, label: string, price: number, planned = false): LineSource =>
  ({ key: planned ? `plan:pm:${key}` : key, type: planned ? "planned" : key, label, price, price_ticks: price * 4 }) as LineSource;
const lines = (...sources: LineSource[]) => levelLines(sources, 7600, "MES");
const card = (t: TradeRecord, plans: PlanningSession[] = [], drawn = lines()) => openTradeCard(t, plans, [], "ORB Reclaim", drawn);

test("the three boxes stay apart and what matters now is the plan's invalidation", () => {
  const view = card(
    trade({ playbook_id: "orb", pre_trade_thesis: "strong open", initial_stop_price: 7595 }),
    [plan({ observations: "shelf at 7598", watch_playbook_ids: ["orb"], intentions: { thesis: "reclaim holds", invalidation: "5m close under 7596" } })],
    lines(level("pdh_rth", "PDH", 7604)),
  )!;
  assert.deepEqual(view.before.map((line) => line.label), ["Thesis", "Notes", "Watch list"]);
  assert.deepEqual(view.timeUnknown.map((line) => line.label), ["Playbook", "Thesis", "First stop"]);
  assert.deepEqual(view.machine, [{ label: "PDH", text: "7604.00 · 4.00 pts above entry" }]);
  assert.equal(view.invalidation, "5m close under 7596");
  assert.equal(view.reasonUnrecorded, false);
});

test("the machine's read never fills a missing reason", () => {
  const view = card(trade(), [], lines(level("pdh_rth", "PDH", 7600)))!;
  assert.equal(view.reasonUnrecorded, true);
  assert.equal(view.machine[0].text, "7600.00 · at your entry");
  assert.equal(view.invalidation, null);
});

test("a blank plan, an untouched checklist, No Setup and a bare stop are not reasons", () => {
  const view = card(
    trade({ playbook_id: NO_SETUP_ID, checklist_state: [{ id: "a", label: "Wait", checked: false }], initial_stop_price: 7595 }),
    [plan({ observations: "  ", watch_playbook_ids: [NO_SETUP_ID] })],
  )!;
  assert.equal(view.reasonUnrecorded, true);
  assert.deepEqual(view.timeUnknown, [{ label: "First stop", text: "7595.00" }]);
});

test("words added to the plan after entry are not shown as before entry", () => {
  const edited = plan({
    observations: "written after", intentions: { thesis: "hindsight", invalidation: "hindsight" },
    revisions: [{ id: "r", saved_at: "2026-11-12T15:40:00Z", after_the_fact: true, observations: "", watch_playbook_ids: [], levels: [] }],
  });
  const view = card(trade(), [edited])!;
  assert.deepEqual(view.before, []);
  assert.equal(view.invalidation, null);
  assert.equal(view.reasonUnrecorded, true);
});

test("plan choice: written beats newer blank; later, practice, other-day, other-symbol and other-account plans are ignored", () => {
  const written = plan({ id: "written", observations: "shelf" });
  const blank = plan({ id: "blank", created_at: "2026-11-12T14:00:00Z" });
  const no = [
    plan({ id: "late", created_at: "2026-11-12T16:00:00Z", observations: "x" }),
    plan({ id: "practice", practice_session_id: "p1", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "yesterday", session_date: "2026-11-11", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "mnq", symbol: "MNQ", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "account", account_id: "other", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
  ];
  assert.equal(planAtEntry([blank, ...no, written], trade())?.id, "written");
  assert.equal(planAtEntry([blank, ...no], trade())?.id, "blank");
  assert.equal(planAtEntry(no, trade()), null);
});

test("machine levels: nearest first, at most three, and the trader's own planned levels are left out", () => {
  const view = card(trade(), [], lines(
    level("pdh_rth", "PDH", 7620), level("onh", "ONH", 7603), level("onl", "ONL", 7590), level("rth_open", "RTH Open", 7599),
    level("a", "My shelf", 7601, true), level("b", "My high", 7603, true),
  ))!;
  assert.deepEqual(view.machine.map((line) => line.label), ["RTH Open", "ONH", "ONL"]);
});

test("closed and practice trades get no card", () => {
  assert.equal(card(trade({ exit_time: "2026-11-12T16:00:00Z", exit_price: 7605, status: "closed" })), null);
  assert.equal(card(trade({ practice_session_id: "p1", account_id: "a1" })), null);
});
