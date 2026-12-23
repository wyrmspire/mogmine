// Regression for the /eye crash of 2026-12-22 (diagnosis: MogSort
// coordination/2026-12-22-2222-tappy-lane2-result-eye-crash-diagnosis.md).
// PR #414 declared EyeScreen's swipe `useRef` AFTER the loading and
// unavailable early returns, so the loading -> ready render called one
// more hook than the previous render and React threw its hooks-order
// invariant, unmounting the whole page. The pure-logic eye tests could
// not see it; this source-level check can: inside EyeScreen, every hook
// call must come before the first conditional return.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function eyeScreenBody(): string {
  const src = fs.readFileSync(path.join(process.cwd(), "components/EyeScreen.tsx"), "utf-8");
  const start = src.indexOf("export function EyeScreen()");
  assert.ok(start >= 0, "EyeScreen component not found");
  return src.slice(start);
}

test("EyeScreen calls every hook before its first conditional return", () => {
  const body = eyeScreenBody();
  const firstReturn = body.indexOf('if (state.kind === "loading")');
  assert.ok(firstReturn > 0, "loading early return not found");
  const lateHooks = [...body.slice(firstReturn).matchAll(/\buse(?:State|Effect|Ref|Callback|Memo|Reducer|Context)\s*\(/g)];
  assert.deepEqual(
    lateHooks.map((m) => m[0]),
    [],
    "hooks after a conditional return break the rules of hooks when state changes render path",
  );
});

test("EyeScreen swipe ref is declared with the top-of-component hooks", () => {
  const body = eyeScreenBody();
  const refAt = body.indexOf("const touchStart = useRef");
  assert.ok(refAt > 0, "touchStart useRef not found");
  assert.ok(
    refAt < body.indexOf('if (state.kind === "loading")'),
    "touchStart must be declared before the loading early return",
  );
});
