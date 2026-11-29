import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { newPlanningSession } from "../plans.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";

const planSheetSrc = readFileSync(new URL("../../components/PlanSheet.tsx", import.meta.url), "utf8");
const planLevelsSrc = readFileSync(new URL("../../components/PlanLevelsEditor.tsx", import.meta.url), "utf8");

function lineCount(source: string): number {
  return source.split(/\r?\n/).length;
}

test("PlanSheet split: both PlanSheet.tsx and PlanLevelsEditor.tsx stay strictly <= 450 lines (#177)", () => {
  const sheetLines = lineCount(planSheetSrc);
  const editorLines = lineCount(planLevelsSrc);

  assert.ok(sheetLines <= 450, `PlanSheet.tsx has ${sheetLines} lines (expected <= 450)`);
  assert.ok(editorLines <= 450, `PlanLevelsEditor.tsx has ${editorLines} lines (expected <= 450)`);
});

test("PlanSheet split: preserves PlanSheet export, renders PlanLevelsEditor, and sets symbol + DEFAULT_OWNER_USER_ID on new plans (Invariant 7 / PS-3)", () => {
  assert.match(planSheetSrc, /export function PlanSheet\(/);
  assert.match(planSheetSrc, /import \{ PlanLevelsEditor \} from "\.\/PlanLevelsEditor"/);
  assert.match(planSheetSrc, /<PlanLevelsEditor\b/);
  assert.match(planSheetSrc, /const symbol = "MES"/);
  assert.match(planSheetSrc, /newPlanningSession\(\{[\s\S]*?\bsymbol\b[\s\S]*?\}\)/);

  const created = newPlanningSession({
    id: "plan-split-check",
    session_date: "2026-11-29",
    symbol: "mes",
    name: "Pre-market (New York)",
    preset: "pre_market",
    anchor_time_utc: "2026-11-29T14:30:00Z",
    observations: "",
    bias: null,
    watch_playbook_ids: [],
    levels: [],
    now: "2026-11-29T14:00:00Z",
  });

  assert.equal(created.user_id, DEFAULT_OWNER_USER_ID);
  assert.equal(created.symbol, "MES");
});

test("PlanLevelsEditor preserves client directive, a11y labels, 44px touch targets, .num formatting, and tick-snapping", () => {
  assert.match(planLevelsSrc, /^"use client";/);
  assert.match(planLevelsSrc, /export function PlanLevelsEditor\(/);
  assert.match(planLevelsSrc, /aria-label="Planned levels"/);
  assert.match(planLevelsSrc, /aria-label="Level price down one tick"/);
  assert.match(planLevelsSrc, /aria-label="Level price up one tick"/);
  assert.match(planLevelsSrc, /aria-label=\{`Remove level \$\{lvl\.label\}`\}/);
  assert.match(planLevelsSrc, /minHeight:\s*44/);
  assert.match(planLevelsSrc, /planned-level-price num tabular-nums/);
  assert.match(planLevelsSrc, /\bstepPriceText\(/);
  assert.match(planLevelsSrc, /\btoTicks\(/);
  assert.match(planLevelsSrc, /\bcreatePlannedLevel\(/);
});
