import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { formatRateWithCount } from "../format.ts";
import type { ReviewQueueKeyAction, ReviewQueueKeyInput } from "../../components/ReviewScreen.tsx";

const ROOT = path.resolve(process.cwd());
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), "utf-8");

const requireFromRoot = createRequire(path.join(ROOT, "package.json"));
function loadReviewScreenModule(): {
  resolveReviewQueueKeyAction: (input: ReviewQueueKeyInput) => ReviewQueueKeyAction | null;
} {
  const { outputText } = ts.transpileModule(readSource("components/ReviewScreen.tsx"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} as Record<string, unknown> };
  const stubRequire = (id: string) => (id === "react/jsx-runtime" ? requireFromRoot("react/jsx-runtime") : {});
  new Function("require", "module", "exports", outputText)(stubRequire, mod, mod.exports);
  return mod.exports as { resolveReviewQueueKeyAction: (input: ReviewQueueKeyInput) => ReviewQueueKeyAction | null };
}

test("formatRateWithCount handles empty, invalid, early, full-sample, clamping, and custom minN", () => {
  assert.equal(formatRateWithCount(0, 0), "—");
  assert.equal(formatRateWithCount(3, -4), "—");
  assert.equal(formatRateWithCount(Number.NaN, 10), "—");
  assert.equal(formatRateWithCount(5, Number.NaN), "—");
  assert.equal(formatRateWithCount(5, Number.POSITIVE_INFINITY), "—");
  assert.equal(formatRateWithCount(0, 0, { empty: "n/a" }), "n/a");

  // Small sample (< 10 by default) prints count + early
  assert.equal(formatRateWithCount(4, 5), "4/5 · early");
  assert.equal(formatRateWithCount(0, 1), "0/1 · early");
  assert.equal(formatRateWithCount(9, 9), "9/9 · early");

  // Clamping num into [0, den]
  assert.equal(formatRateWithCount(-2, 5), "0/5 · early");
  assert.equal(formatRateWithCount(12, 5), "5/5 · early");

  // Full sample (>= 10 by default) prints count + rounded percentage
  assert.equal(formatRateWithCount(8, 10), "8/10 (80%)");
  assert.equal(formatRateWithCount(10, 12), "10/12 (83%)");

  // Custom minN
  assert.equal(formatRateWithCount(4, 5, { minN: 5 }), "4/5 (80%)");
  assert.equal(formatRateWithCount(4, 5, { minN: 6 }), "4/5 · early");
});

test("formatRateWithCount is wired into RunningStatsCard, PlaybookBinder, DrillScreen, and DayReviewScreen", () => {
  for (const file of [
    "components/RunningStatsCard.tsx",
    "components/PlaybookBinder.tsx",
    "components/DrillScreen.tsx",
    "components/DayReviewScreen.tsx",
  ]) {
    const src = readSource(file);
    assert.match(src, /formatRateWithCount\(/, `${file} should use formatRateWithCount`);
  }
  assert.doesNotMatch(readSource("components/RunningStatsCard.tsx"), /formatPercent\(/);
});

test("ReviewScreen keyboard navigation contract: J/K/Arrows move, Enter opens, Esc clears, inputs and modifiers are safe", () => {
  const { resolveReviewQueueKeyAction } = loadReviewScreenModule();

  // Move down: J / j / ArrowDown
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "j", position: 0, count: 3 }), { type: "move", nextIndex: 1 });
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "J", position: 1, count: 3 }), { type: "move", nextIndex: 2 });
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "ArrowDown", position: 2, count: 3 }), { type: "move", nextIndex: 2 });

  // Move up: K / k / ArrowUp
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "k", position: 2, count: 3 }), { type: "move", nextIndex: 1 });
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "K", position: 1, count: 3 }), { type: "move", nextIndex: 0 });
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "ArrowUp", position: 0, count: 3 }), { type: "move", nextIndex: 0 });

  // Enter opens selected trade only when focus is not already on an interactive link/button
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "Enter", position: 1, count: 3, isInteractiveTarget: false }), { type: "open" });
  assert.equal(resolveReviewQueueKeyAction({ key: "Enter", position: 1, count: 3, isInteractiveTarget: true }), null);

  // Escape clears focus
  assert.deepEqual(resolveReviewQueueKeyAction({ key: "Escape", position: 1, count: 3 }), { type: "clear" });

  // Input / textarea / select / contentEditable safety
  for (const targetTagName of ["INPUT", "TEXTAREA", "SELECT", "input", "textarea", "select"]) {
    assert.equal(resolveReviewQueueKeyAction({ key: "j", targetTagName, position: 0, count: 3 }), null);
    assert.equal(resolveReviewQueueKeyAction({ key: "Enter", targetTagName, position: 0, count: 3 }), null);
    assert.equal(resolveReviewQueueKeyAction({ key: "Escape", targetTagName, position: 0, count: 3 }), null);
  }
  assert.equal(resolveReviewQueueKeyAction({ key: "j", isContentEditable: true, position: 0, count: 3 }), null);

  // Modifier shortcut safety
  assert.equal(resolveReviewQueueKeyAction({ key: "j", metaKey: true, position: 0, count: 3 }), null);
  assert.equal(resolveReviewQueueKeyAction({ key: "k", ctrlKey: true, position: 1, count: 3 }), null);
  assert.equal(resolveReviewQueueKeyAction({ key: "ArrowDown", altKey: true, position: 0, count: 3 }), null);

  // Modal dialog safety and empty queue
  assert.equal(resolveReviewQueueKeyAction({ key: "j", hasOpenDialog: true, position: 0, count: 3 }), null);
  assert.equal(resolveReviewQueueKeyAction({ key: "j", position: 0, count: 0 }), null);

  // Source UI contract: desktop hint and queue-card wiring
  const src = readSource("components/ReviewScreen.tsx");
  assert.ok(src.includes("J/K move · Enter open · Esc clear"), "ReviewScreen must display keyboard hint");
  assert.ok(src.includes('aria-describedby="review-keyboard-hint"'), "Queue card must reference keyboard hint");
  assert.ok(src.includes('window.addEventListener("keydown", onKeyDown)'), "ReviewScreen must attach keydown listener");
});
