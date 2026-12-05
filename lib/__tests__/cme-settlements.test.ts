import test from "node:test";
import assert from "node:assert/strict";
import { ingestCmeSettlementFile, leadMonthContract, parseCmeSettlementFile, pickLeadSettlement } from "../market-data/cme-settlements.ts";
import type { SettlementStore, StoredSettlement } from "../market-data/settlement-store.ts";

test("parses header-driven CSV and skips blanks", () => {
  assert.deepEqual(parseCmeSettlementFile("Symbol,Settle Price\nMESZ6,7197.25\nESZ6,7197.25\nMESM7,---\n"), [
    { contract: "MESZ6", settle: 7197.25 }, { contract: "ESZ6", settle: 7197.25 },
  ]);
});

test("parses conservative FIXML settlement rows", () => {
  assert.deepEqual(parseCmeSettlementFile('<FIXML><Instrmt Sym="ESZ6"><Full SettlPx="7197.25"/></Instrmt></FIXML>'), [{ contract: "ESZ6", settle: 7197.25 }]);
});

test("selects the lead quarterly contract and prefers micro", () => {
  assert.equal(leadMonthContract("ES", "2026-11-20"), "ESZ6");
  assert.equal(leadMonthContract("ES", "2026-12-04"), "ESZ6");
  assert.equal(leadMonthContract("ES", "2026-12-16"), "ESH7");
  assert.deepEqual(pickLeadSettlement([{ contract: "ESZ6", settle: 7197.25 }, { contract: "MESZ6", settle: 7197.5 }], "MES", "2026-12-04"), { contract: "MESZ6", settle: 7197.5 });
  assert.deepEqual(pickLeadSettlement([{ contract: "ESZ6", settle: 7197.25 }], "MES", "2026-12-04"), { contract: "ESZ6", settle: 7197.25 });
});

test("ingests both micro symbols into the source-specific store", async () => {
  const rows: StoredSettlement[] = [];
  const store: SettlementStore = { getSettlements: async () => rows, putSettlement: async (row) => { rows.push(row); } };
  const result = await ingestCmeSettlementFile(store, "Symbol,Settle Price\nMESZ6,7197.25\nESZ6,7197.25\nMNQZ6,25000\nNQZ6,25000\n", "2026-12-04");
  assert.equal(result.length, 2); assert.deepEqual(rows.map((row) => row.source), ["cme", "cme"]);
});
