import test from "node:test";
import assert from "node:assert/strict";
import { entryReceipt } from "../entry-receipt.ts";
import type { PlanningSession } from "../plans.ts";
import type { PlaybookVersion } from "../playbooks.ts";
import type { TradeRecord } from "../trades.ts";

const ENTRY = "2026-11-12T14:35:00Z";

const plan = (over: Partial<PlanningSession> = {}): PlanningSession =>
  ({
    id: "pm",
    user_id: "demo-owner",
    session_date: "2026-11-12",
    symbol: "MES",
    name: "Pre-market",
    preset: "pre_market",
    anchor_time_utc: "2026-11-12T14:30:00Z",
    created_at: "2026-11-12T13:00:00Z",
    updated_at: "2026-11-12T13:00:00Z",
    observations: "watching the shelf",
    watch_playbook_ids: ["orb"],
    levels: [],
    intentions: { thesis: "reclaim holds", invalidation: "close back under the shelf" },
    revisions: [],
    ...over,
  }) as PlanningSession;

const trade = (over: Partial<TradeRecord> = {}): TradeRecord =>
  ({
    id: "t1",
    entry_time: ENTRY,
    playbook_id: null,
    playbook_version: null,
    pre_trade_thesis: "",
    checklist_state: [],
    initial_stop_price: null,
    initial_stop_set_at: null,
    recorded_at: null,
    practice_session_id: null,
    ...over,
  }) as TradeRecord;

const version = (created_at: string): PlaybookVersion => ({
  playbook_id: "orb",
  version: 3,
  created_at,
  name: "ORB Reclaim",
  default_style: "scalp",
  checklist_rules: [],
});

test("box 1: the plan as of entry, with its written invalidation as what matters now", () => {
  const r = entryReceipt(trade({ playbook_id: "orb" }), plan());
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.before_entry?.watched, true);
  assert.equal(r.before_entry?.intentions?.thesis, "reclaim holds");
  assert.equal(r.invalidation, "close back under the shelf");
  assert.equal(r.reason_unrecorded, false);
});

test("box 1: a playbook added to the watch list after entry is not counted as watched", () => {
  // Revisions snapshot the state BEFORE an edit, stamped with the edit time:
  // the 14:40 revision holds the pre-edit list (empty), the plan's current
  // list holds the post-edit one (orb added at 14:40, after the 14:35 entry).
  const late = plan({
    watch_playbook_ids: ["orb"],
    revisions: [
      {
        id: "r1",
        saved_at: "2026-11-12T14:40:00Z",
        after_the_fact: true,
        observations: "",
        watch_playbook_ids: [],
        levels: [],
      },
    ],
  });
  const r = entryReceipt(trade({ playbook_id: "orb" }), late);
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.before_entry?.watched, false);
});

test("box 1: a plan created after entry contributes nothing before entry", () => {
  const r = entryReceipt(trade(), plan({ created_at: "2026-11-12T15:00:00Z" }));
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.before_entry, null);
  assert.equal(r.invalidation, null);
});

test("box 2: thesis, checklist and first stop sit in time-unknown, never in box 1", () => {
  const r = entryReceipt(
    trade({
      pre_trade_thesis: "looked strong",
      checklist_state: [
        { id: "a", label: "Stop", checked: true },
        { id: "b", label: "Wait", checked: false },
      ],
      initial_stop_price: 7600,
      initial_stop_set_at: ENTRY,
    }),
    null,
  );
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.before_entry, null);
  assert.equal(r.time_unknown.thesis, "looked strong");
  assert.deepEqual(r.time_unknown.rules, { followed: 1, total: 2 });
  assert.equal(r.time_unknown.initial_stop_price, 7600);
  // The stop's time equals the entry time here; the receipt must not promote
  // it into a before-entry fact or into what-matters-now.
  assert.equal(r.invalidation, null);
  assert.equal(r.reason_unrecorded, false);
});

test("tag timing: recorded_at after entry proves the tag was made after entry", () => {
  const r = entryReceipt(trade({ playbook_id: "orb", playbook_version: 3, recorded_at: "2026-11-12T15:10:00Z" }), null);
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.tag_timing, "after_entry");
});

test("tag timing: a playbook version created after entry also proves after", () => {
  const r = entryReceipt(trade({ playbook_id: "orb", playbook_version: 3, recorded_at: ENTRY }), null, [
    version("2026-11-12T14:50:00Z"),
  ]);
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.tag_timing, "after_entry");
});

test("tag timing: both bounds at or before entry stays unknown, never 'before'", () => {
  const r = entryReceipt(trade({ playbook_id: "orb", playbook_version: 3, recorded_at: ENTRY }), null, [
    version("2026-11-12T13:00:00Z"),
  ]);
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.tag_timing, "unknown");
});

test("nothing recorded is said plainly", () => {
  const r = entryReceipt(trade(), null);
  assert.equal(r.kind, "receipt");
  if (r.kind !== "receipt") return;
  assert.equal(r.reason_unrecorded, true);
  assert.equal(r.before_entry, null);
  assert.equal(r.invalidation, null);
});

test("practice trades are refused: the two clocks cannot be compared", () => {
  const r = entryReceipt(trade({ practice_session_id: "pass-1" }), plan());
  assert.equal(r.kind, "refused_practice");
});
