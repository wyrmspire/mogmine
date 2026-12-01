import test from "node:test";
import assert from "node:assert/strict";
import { buildMogMineStateSnapshot } from "../state-snapshot.ts";

test("state snapshot keeps workspaces and unavailable inputs separate", () => {
  const snapshot = buildMogMineStateSnapshot({ owner_user_id: "owner-a", email: "a@example.test", fixedR: 12500, rSource: "account", accounts: [{ id: "a" }], trades: [{ account_id: "a", status: "closed", review_status: "new", quick_tags: [], entry_time: "2026-12-01T15:00:00Z", risk_cents: 50 }], practice: { sessions: [{}] }, archive: null });
  assert.equal(snapshot.identity.fingerprint, "owner-10fea36e");
  assert.equal(snapshot.today.practice.value?.sessions, 1);
  assert.equal(snapshot.data_health.archive.availability, "unavailable");
  assert.equal(snapshot.settings.effective_fixed_r_cents, 12500);
});

test("snapshot never includes a second owner", () => {
  const snapshot = buildMogMineStateSnapshot({ owner_user_id: "owner-a", email: "a@example.test", key: { token_id: "key-a", scopes: ["read"] } });
  assert.equal(snapshot.identity.owner_user_id, "owner-a");
  assert.deepEqual(snapshot.identity.key, { token_id: "key-a", scopes: ["read"] });
  assert.equal("owner-b" in snapshot, false);
});
