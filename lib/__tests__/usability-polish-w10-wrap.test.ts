import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("usability polish w10-wrap: KeyboardHint hides shortcut hints on touch-only viewports", () => {
  const src = readFileSync("components/KeyboardHint.tsx", "utf8");
  assert.match(src, /\(pointer: fine\)/);
  assert.match(src, /useSyncExternalStore/);
});

test("usability polish w10-wrap: StrategyLabProjectBar labels 1R sizing basis as Hypothetical", () => {
  const src = readFileSync("components/StrategyLabProjectBar.tsx", "utf8");
  assert.match(src, /Hypothetical/);
  assert.match(src, /1R sizing basis/);
});

test("usability polish w10-wrap: TodayScreen places PlanCard and Daily Review ahead of TodayDecisionCockpit", () => {
  const src = readFileSync("components/TodayScreen.tsx", "utf8");
  const planIdx = src.indexOf("<PlanCard ");
  const reviewIdx = src.indexOf("daily-review-cta");
  const cockpitIdx = src.indexOf("<TodayDecisionCockpit");
  assert.ok(planIdx > 0 && reviewIdx > 0 && cockpitIdx > 0);
  assert.ok(planIdx < cockpitIdx, "PlanCard should appear before TodayDecisionCockpit");
  assert.ok(reviewIdx < cockpitIdx, "Daily Review CTA should appear before TodayDecisionCockpit");
});

test("usability polish w10-wrap: PlaybookBinder mounts PlaybookEvidenceStrip as a client component", () => {
  const src = readFileSync("components/PlaybookBinder.tsx", "utf8");
  assert.match(src, /^"use client";/);
  assert.match(src, /<PlaybookEvidenceStrip /);
});
