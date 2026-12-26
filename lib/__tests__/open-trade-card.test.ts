import test from "node:test";
import assert from "node:assert/strict";
import { levelLines } from "../chart-levels.ts";
import type { LineSource } from "../chart-levels.ts";
import { openTradeCard, plansAtEntry } from "../open-trade-card.ts";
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

test("plan choice: every plan from before entry is read, newest first; later, practice, other-day, other-symbol and other-account plans are ignored", () => {
  const written = plan({ id: "written", observations: "shelf" });
  const blank = plan({ id: "blank", created_at: "2026-11-12T14:00:00Z" });
  const no = [
    plan({ id: "late", created_at: "2026-11-12T16:00:00Z", observations: "x" }),
    plan({ id: "practice", practice_session_id: "p1", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "yesterday", session_date: "2026-11-11", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "mnq", symbol: "MNQ", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
    plan({ id: "account", account_id: "other", observations: "x", created_at: "2026-11-12T15:00:00Z" }),
  ];
  assert.deepEqual(plansAtEntry([written, ...no, blank], trade()).map((item) => item.id), ["blank", "written"]);
});

test("machine levels: nearest first, at most three, and the trader's own planned levels are left out", () => {
  const view = card(trade(), [], lines(
    level("pdh_rth", "PDH", 7620), level("onh", "ONH", 7603), level("onl", "ONL", 7590), level("rth_open", "RTH Open", 7599),
    level("a", "My shelf", 7601, true), level("b", "My high", 7603, true),
  ))!;
  assert.deepEqual(view.machine.map((line) => line.label), ["RTH Open", "ONH", "ONL"]);
});

test("a plan is never hidden behind another: shared prep and the account's plan both speak", () => {
  const prep = plan({ id: "prep", name: "Prep", observations: "shelf at 7598", watch_playbook_ids: ["orb"], intentions: { invalidation: "under 7590" } });
  const own = plan({ id: "own", name: "Account", account_id: "a1", created_at: "2026-11-12T14:00:00Z", observations: "one try only" });
  const view = card(trade({ account_id: "a1", playbook_id: "orb" }), [prep, own])!;
  assert.equal(view.invalidation, "under 7590");
  assert.equal(view.planName, "Account, Prep");
  assert.deepEqual(view.before.map((line) => line.text), ["one try only", "shelf at 7598", "ORB Reclaim was on it"]);
  const both = card(trade({ account_id: "a1" }), [prep, { ...own, intentions: { invalidation: "under 7596" } }])!;
  assert.equal(both.invalidation, "under 7596");
  assert.ok(both.before.some((line) => line.label === "Invalidation" && line.text === "under 7590"));
});

test("a planned level at the same price never speaks for the machine, whatever the order or name", () => {
  const pdh = level("pdh_rth", "PDH", 7603);
  assert.equal(card(trade(), [], lines(level("a", "My high", 7603, true), pdh))!.machine[0].label, "PDH");
  assert.deepEqual(card(trade(), [], lines(pdh, level("a", "Mine / high", 7603, true)))!.machine, []);
});

test("a tag recorded after entry says so, and a second edit after entry changes nothing", () => {
  const view = card(trade({ playbook_id: "orb", recorded_at: "2026-11-12T15:50:00Z" }), [plan({
    observations: "third version",
    revisions: [
      { id: "r1", saved_at: "2026-11-12T15:40:00Z", after_the_fact: true, observations: "before entry", watch_playbook_ids: [], levels: [] },
      { id: "r2", saved_at: "2026-11-12T15:45:00Z", after_the_fact: true, observations: "second version", watch_playbook_ids: [], levels: [] },
    ],
  })])!;
  assert.deepEqual(view.before, [{ label: "Notes", text: "before entry" }]);
  assert.equal(view.timeUnknown[0].text, "ORB Reclaim · tagged after entry");
});

test("closed and practice trades get no card", () => {
  assert.equal(card(trade({ exit_time: "2026-11-12T16:00:00Z", exit_price: 7605, status: "closed" })), null);
  assert.equal(card(trade({ practice_session_id: "p1", account_id: "a1" })), null);
});
