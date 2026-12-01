import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readOwnerState } from "../agent/state.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";

const route = readFileSync(new URL("../../app/api/v1/state/route.ts", import.meta.url), "utf8");
const handler = readFileSync(new URL("../agent/state.ts", import.meta.url), "utf8");
const screen = readFileSync(new URL("../../components/StateScreen.tsx", import.meta.url), "utf8");

test("state route delegates to owner-authenticated aggregate and accepts no owner selector", () => {
  assert.match(route, /handleStateRequest\(request\)/);
  assert.match(handler, /authenticateAgent\(request, deps\)/);
  assert.match(handler, /ctx\.userId/);
  assert.doesNotMatch(route + handler, /searchParams\.get\(["']owner/);
});

test("owner aggregate reads server repositories through bound commands", () => {
  for (const key of ["accounts", "trades", "plans", "daily_reviews", "practice_sessions", "lab_projects"]) {
    assert.match(handler, new RegExp(`commands\\.list\\(\\"${key}\\"`));
  }
  assert.match(handler, /commands\.readSingleton\("prefs"\)/);
});

test("human State rendering uses local stores and never depends on an agent key", () => {
  assert.match(screen, /buildMogMineStateSnapshot/);
  assert.match(screen, /useJournal\(\)/);
  assert.match(screen, /useAccounts\(\)/);
  assert.doesNotMatch(screen, /fetch\(["']\/api\/v1\/state/);
  assert.doesNotMatch(screen, /mmk_/);
});

test("aggregate keeps successful owner reads when one repository is unavailable", async () => {
  const commands = {
    list: async (key: string) => key === "plans"
      ? { ok: false, error: { code: "unavailable", message: "missing table" } }
      : { ok: true, value: [] },
    readSingleton: async () => ({ ok: true, value: null }),
  } as unknown as JournalCommands;
  const snapshot = await readOwnerState({
    ownerId: "owner-a", tokenId: "key-a", scopes: ["read"], commands,
    nowMs: Date.parse("2026-12-01T15:00:00Z"), archiveStatus: null,
  });
  assert.equal(snapshot.identity.owner_user_id, "owner-a");
  assert.equal(snapshot.today.trading.availability, "available");
  assert.equal(snapshot.today.plans.availability, "unavailable");
  assert.equal(snapshot.today.reviews.availability, "available");
});
