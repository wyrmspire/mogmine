import test from "node:test";
import assert from "node:assert/strict";
import { createSettlementStore } from "../market-data/settlement-store.ts";

function fakeClient(error: { code?: string; message?: string }) {
  return { from: () => ({ select: () => ({ eq() { return this; }, order() { return Promise.resolve({ data: null, error }); } }), upsert: async () => ({ error }) }) };
}
const row = { symbol: "MES=F" as const, sessionDate: "2026-11-23", contract: null, settle: 7197.25, source: "cme" as const, statedBy: null, publishedAt: null };

test("missing settlement table reads as empty and refuses writes", async () => {
  const store = createSettlementStore(fakeClient({ code: "PGRST205", message: "mogmine_market_settlements missing" }) as never);
  assert.ok(store); assert.deepEqual(await store.getSettlements("MES=F", row.sessionDate), []);
  await assert.rejects(() => store.putSettlement(row), /settlement storage is not enabled \(migration pending\)/);
});

test("other settlement store errors are not hidden", async () => {
  const store = createSettlementStore(fakeClient({ code: "XX", message: "database down" }) as never);
  await assert.rejects(() => store!.getSettlements("MES=F", row.sessionDate), /database down/);
  await assert.rejects(() => store!.putSettlement(row), /database down/);
});
