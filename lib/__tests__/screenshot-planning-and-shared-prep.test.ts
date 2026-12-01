// Tests for screenshot planning, attachment sanitization, shared prep visibility, cursor cutoff, and level verification (#WRAP-05).

import test from "node:test";
import assert from "node:assert";
import {
  sanitizePlanAttachment,
  verifyProposedPlanLevels,
  visiblePlansForContext,
  MAX_ATTACHMENT_BYTE_SIZE,
} from "../plan-attachments.ts";
import { sanitizePlanningSession } from "../plans-sanitize.ts";
import type { PlanningSession } from "../plans.ts";

test("sanitizePlanAttachment validates mime types, size cap, and local previews", () => {
  const valid = sanitizePlanAttachment({
    id: "att-1",
    kind: "chart_screenshot",
    label: "  Pre-market setup  ",
    mime_type: "image/png",
    byte_size: 1024,
    local_data_url: "data:image/png;base64,iVBORw0KGgo=",
    captured_at: "2026-11-30T08:30:00Z",
  });

  assert.notStrictEqual(valid, null);
  assert.strictEqual(valid?.label, "Pre-market setup");
  assert.strictEqual(valid?.mime_type, "image/png");
  assert.strictEqual(valid?.byte_size, 1024);
  assert.strictEqual(valid?.local_data_url, "data:image/png;base64,iVBORw0KGgo=");

  // Invalid mime type
  const badMime = sanitizePlanAttachment({
    id: "att-2",
    kind: "chart_screenshot",
    label: "Bad",
    mime_type: "application/pdf",
    byte_size: 1024,
    local_data_url: "data:image/png;base64,abc",
  });
  assert.strictEqual(badMime, null);

  // Exceeds byte size cap
  const tooLarge = sanitizePlanAttachment({
    id: "att-3",
    kind: "chart_screenshot",
    label: "Huge",
    mime_type: "image/jpeg",
    byte_size: MAX_ATTACHMENT_BYTE_SIZE + 1,
    local_data_url: "data:image/jpeg;base64,abc",
  });
  assert.strictEqual(tooLarge, null);
});

test("verifyProposedPlanLevels checks price ranges and tolerance correctly", () => {
  const bars = [
    { low: 5800, high: 5850 },
    { low: 5810, high: 5860 },
  ];

  // Within range
  const res1 = verifyProposedPlanLevels([{ price: 5830, symbol: "MES" }], bars);
  assert.strictEqual(res1.status, "verified");

  // Slightly out of range (beyond tolerance 2.0)
  const res2 = verifyProposedPlanLevels([{ price: 5865, symbol: "MES" }], bars);
  assert.strictEqual(res2.status, "out_of_range");

  // Using explicit bounds object
  const res3 = verifyProposedPlanLevels([{ price: 5815 }], { min: 5800, max: 5900 });
  assert.strictEqual(res3.status, "verified");
});

test("visiblePlansForContext handles Trading vs Practice workspaces and replay cursor cutoff", () => {
  const sharedPrep: PlanningSession = {
    id: "plan-shared",
    user_id: "usr-1",
    session_date: "2026-11-30",
    symbol: "MES",
    scope_kind: "shared_prep",
    name: "Shared Pre-Market Prep",
    preset: "pre_market",
    anchor_time_utc: "2026-11-30T13:30:00Z",
    created_at: "2026-11-30T13:00:00Z",
    updated_at: "2026-11-30T13:00:00Z",
    observations: "Watch 5800",
    watch_playbook_ids: [],
    levels: [],
    revisions: [],
  };

  const accountIntention: PlanningSession = {
    id: "plan-acc",
    user_id: "usr-1",
    session_date: "2026-11-30",
    account_id: "acc-funded-1",
    symbol: "MES",
    scope_kind: "account_intention",
    name: "Account 1 Intention",
    preset: null,
    anchor_time_utc: null,
    created_at: "2026-11-30T13:10:00Z",
    updated_at: "2026-11-30T13:10:00Z",
    observations: "Intent",
    watch_playbook_ids: [],
    levels: [],
    revisions: [],
  };

  const practicePassPlan: PlanningSession = {
    id: "plan-pass",
    user_id: "usr-1",
    session_date: "2026-11-30",
    account_id: "acc-prac-1",
    practice_session_id: "prac-sess-1",
    symbol: "MES",
    scope_kind: "practice_pass",
    name: "Practice Pass Plan",
    preset: null,
    anchor_time_utc: null,
    created_at: "2026-11-30T13:15:00Z",
    updated_at: "2026-11-30T13:15:00Z",
    observations: "Practice",
    watch_playbook_ids: [],
    levels: [],
    revisions: [],
  };

  const futureSharedPrep: PlanningSession = {
    id: "plan-future",
    user_id: "usr-1",
    session_date: "2026-11-30",
    symbol: "MES",
    scope_kind: "shared_prep",
    name: "Future Post-Cursor Prep",
    preset: "pre_power_hour",
    anchor_time_utc: "2026-11-30T19:00:00Z",
    created_at: "2026-11-30T18:00:00Z", // created at 18:00
    updated_at: "2026-11-30T18:00:00Z",
    observations: "Future",
    watch_playbook_ids: [],
    levels: [],
    revisions: [],
  };

  const allPlans = [sharedPrep, accountIntention, practicePassPlan, futureSharedPrep];

  // 1. Trading Workspace: shows shared prep + matching account intentions
  const tradingVisible = visiblePlansForContext({
    plans: allPlans,
    workspace: "trading",
    sessionDate: "2026-11-30",
    accountId: "acc-funded-1",
  });
  assert.strictEqual(tradingVisible.some(p => p.id === "plan-shared"), true);
  assert.strictEqual(tradingVisible.some(p => p.id === "plan-acc"), true);
  assert.strictEqual(tradingVisible.some(p => p.id === "plan-pass"), false);

  // 2. Practice Workspace without cursor: pass plan remains visible, shared prep fails closed
  const practiceVisible = visiblePlansForContext({
    plans: allPlans,
    workspace: "practice",
    sessionDate: "2026-11-30",
    practiceSessionId: "prac-sess-1",
  });
  assert.strictEqual(practiceVisible.some(p => p.id === "plan-pass"), true);
  assert.strictEqual(practiceVisible.some(p => p.id === "plan-shared"), false);
  assert.strictEqual(practiceVisible.some(p => p.id === "plan-future"), false);

  // 3. Practice Workspace WITH replay cursor at 17:30 (before future prep at 18:00): future prep must be hidden!
  const practiceWithCursor = visiblePlansForContext({
    plans: allPlans,
    workspace: "practice",
    sessionDate: "2026-11-30",
    practiceSessionId: "prac-sess-1",
    replayCursorTime: "2026-11-30T17:30:00Z",
  });
  assert.strictEqual(practiceWithCursor.some(p => p.id === "plan-pass"), true);
  assert.strictEqual(practiceWithCursor.some(p => p.id === "plan-shared"), true);
  assert.strictEqual(practiceWithCursor.some(p => p.id === "plan-future"), false); // Hidden by cursor cutoff!
});
