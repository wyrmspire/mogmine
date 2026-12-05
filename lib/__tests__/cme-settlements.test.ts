import test from "node:test";
import assert from "node:assert/strict";
import { cmeSettlementPublishedAt, ingestCmeSettlementFile, leadMonthContract, parseCmeSettlementFile, pickLeadSettlement } from "../market-data/cme-settlements.ts";
import { equityIndexSessionBounds } from "../session.ts";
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

test("ingested CME rows are stamped available at midnight Chicago at the END of the trade date", async () => {
  // Winter (CST, UTC-6): the stamp is 06:00 UTC on the day AFTER the trade date.
  assert.equal(cmeSettlementPublishedAt("2026-12-04"), "2026-12-05T06:00:00.000Z");
  // Summer (CDT, UTC-5): the same Chicago midnight is 05:00 UTC — the stamp tracks DST.
  assert.equal(cmeSettlementPublishedAt("2026-06-05"), "2026-06-06T05:00:00.000Z");
  // The stamp never precedes the session close: the settlement does not exist before it.
  for (const tradeDate of ["2026-12-04", "2026-06-05", "2026-03-06", "2026-11-02"]) {
    assert.ok(Date.parse(cmeSettlementPublishedAt(tradeDate)) > equityIndexSessionBounds(tradeDate).close, tradeDate);
  }
  const rows: StoredSettlement[] = [];
  const store: SettlementStore = { getSettlements: async () => rows, putSettlement: async (row) => { rows.push(row); } };
  await ingestCmeSettlementFile(store, "Symbol,Settle Price\nESZ6,7197.25\nNQZ6,25000\n", "2026-12-04");
  assert.deepEqual(rows.map((row) => row.publishedAt), ["2026-12-05T06:00:00.000Z", "2026-12-05T06:00:00.000Z"]);
});
