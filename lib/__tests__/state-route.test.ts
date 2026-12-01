import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("state route is owner-authenticated and does not accept an owner selector", () => {
  const source = readFileSync(new URL("../../app/api/v1/state/route.ts", import.meta.url), "utf8");
  assert.match(source, /authenticateAgent\(request, deps\)/);
  assert.match(source, /owner_user_id: ctx\.userId/);
  assert.doesNotMatch(source, /searchParams\.get\(["']owner/);
});
