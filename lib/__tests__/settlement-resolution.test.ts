import test from "node:test";
import assert from "node:assert/strict";
import { chainSettlementSources, settlementProvenance } from "../agent/settlement.ts";
import { productionSettlementSource } from "../agent/production-settlement-source.ts";

const quote = (source: string, price: number, isProxy = false) => ({ symbol: "MES" as const, sessionDate: "2026-11-23", availableAt: Date.parse("2026-11-24T22:00:00Z"), source, price, isProxy });

test("settlement source chain is ordered and catches failures", async () => {
  const yahoo = async () => quote("Yahoo 1d close", 7197.25, true);
  assert.equal((await chainSettlementSources(async () => { throw new Error("down"); }, async () => quote("CME settlement", 7197.25), yahoo)("MES", "2026-11-23"))?.source, "CME settlement");
  assert.equal((await chainSettlementSources(async () => quote("Trader stated settlement", 7190), yahoo)("MES", "2026-11-23"))?.source, "Trader stated settlement");
});

test("settlement provenance includes alternative deltas", () => {
  assert.deepEqual(settlementProvenance({ ...quote("Trader stated settlement", 7190), alternatives: [{ source: "CME settlement", price: 7197.25 }] }), { source: "Trader stated settlement", is_proxy: false, price: 7190, session_date: "2026-11-23", alternatives: [{ source: "CME settlement", price: 7197.25, delta_points: 7.25 }] });
  assert.equal(settlementProvenance(null), null);
});

test("production source falls back to Yahoo when settlement storage is unavailable", async () => {
  const source = productionSettlementSource({ getSettlements: async () => { throw new Error("missing table"); }, putSettlement: async () => {} }, async () => null);
  const result = await source("MES", "2026-11-23");
  assert.equal(result, null);
});

// ---- Coordinator-added acceptance coverage (Wave 24 Lane B) --------------------------------------
// Fixture-based mechanism proofs: the CME quote below is a test fixture at the
// documented Yahoo-derived value, NOT a retrieved CME value (see handoff).
import { buildAgentLevels } from "../agent/levels.ts";
import type { LevelsCandleSource, LevelsSettlementSource } from "../agent/levels.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { SettlementQuote } from "../levels.ts";

const M2 = 60_000;
const SESSION = "2026-11-23";
const PRIOR = previousRegularSessionDate(SESSION);
const priorBounds = equityIndexSessionBounds(PRIOR);
const todayBounds = equityIndexSessionBounds(SESSION);
const flatBars = (from: number, to: number, price = 7200): Candle[] => {
  const out: Candle[] = [];
  for (let time = from; time < to; time += M2) out.push({ time, open: price, high: price, low: price, close: price, volume: 1 });
  return out;
};
const allBars = [...flatBars(priorBounds.open, priorBounds.close), ...flatBars(todayBounds.open, todayBounds.close)];
const candleSource: LevelsCandleSource = async (_symbol, from, to) => ({ bars: allBars.filter((bar) => bar.time >= from && bar.time < to), provider: "databento" });
const noCommands = { listFiltered: async () => ({ ok: true, value: [] }) } as unknown as JournalCommands;
const quoteOf = (over: Partial<SettlementQuote>): SettlementQuote => ({
  symbol: "MES", sessionDate: PRIOR, availableAt: priorBounds.close, price: 7197.25,
  source: "CME settlement", isProxy: false, ...over,
});
async function levelsWith(settlement: LevelsSettlementSource | null) {
  const result = await buildAgentLevels({ symbol: "MES", sessionDate: SESSION, asOfIso: "2026-11-23T14:31:00Z" }, noCommands, candleSource, undefined, settlement);
  assert.equal(result.ok, true);
  return result.value;
}

test("production source prefers the trader-stated value and keeps the CME value as an alternative", async () => {
  const store = {
    getSettlements: async () => [
      { symbol: "MES=F" as const, sessionDate: PRIOR, contract: "ESZ6", settle: 7197.25, source: "cme" as const, statedBy: null, publishedAt: null },
      { symbol: "MES=F" as const, sessionDate: PRIOR, contract: null, settle: 7190, source: "trader_stated" as const, statedBy: "owner-1", publishedAt: null },
    ],
    putSettlement: async () => {},
  };
  const resolved = await productionSettlementSource(store, async () => null)("MES", PRIOR);
  assert.equal(resolved?.price, 7190);
  assert.equal(resolved?.source, "Trader stated settlement");
  assert.deepEqual(resolved?.alternatives, [{ source: "CME settlement", price: 7197.25 }]);
});

test("acceptance fixture: PDC for 2026-11-23 follows the CME quote and names CME in provenance", async () => {
  const payload = await levelsWith(async () => quoteOf({}));
  assert.equal(payload.computed.find((level) => level.key === "pdc")?.value, 7197.25);
  assert.equal(payload.provenance.settlement?.source, "CME settlement");
  assert.equal(payload.provenance.settlement?.is_proxy, false);
  assert.equal(payload.provenance.settlement?.session_date, PRIOR);
  assert.deepEqual(payload.provenance.settlement?.alternatives, []);
});

test("acceptance fixture: a differing CME value moves PDC off the Yahoo-derived 7197.25", async () => {
  const payload = await levelsWith(async () => quoteOf({ price: 7190 }));
  assert.equal(payload.computed.find((level) => level.key === "pdc")?.value, 7190);
  assert.equal(payload.provenance.settlement?.price, 7190);
});

test("acceptance fixture: stated value wins end to end and the CME difference stays visible", async () => {
  const payload = await levelsWith(async () => quoteOf({
    price: 7190, source: "Trader stated settlement",
    alternatives: [{ source: "CME settlement", price: 7197.25 }],
  }));
  assert.equal(payload.computed.find((level) => level.key === "pdc")?.value, 7190);
  assert.deepEqual(payload.provenance.settlement?.alternatives, [{ source: "CME settlement", price: 7197.25, delta_points: 7.25 }]);
});

test("no settlement from any source leaves provenance.settlement null", async () => {
  const payload = await levelsWith(null);
  assert.equal(payload.provenance.settlement, null);
  assert.equal(payload.computed.some((level) => level.key === "pdc"), false);
});

// ---- Wave 25 Lane C: the production chain carries every consulted source -------------------------
// The 2026-12-04 shakedown proved a stated value wins and is named, but the losing Yahoo value
// never reached the payload: alternatives came back empty. These tests pin the assembly at the
// source: winner by precedence, every other consulted quote riding as an alternative.
const row = (source: "cme" | "trader_stated" | "yahoo_1d", settle: number) => ({
  symbol: "MES=F" as const, sessionDate: PRIOR, contract: null, settle, source, statedBy: null, publishedAt: null,
});
const storeOf = (rows: ReturnType<typeof row>[]) => ({ getSettlements: async () => rows, putSettlement: async () => {} });
const yahooQuote = (price: number): SettlementQuote => ({ symbol: "MES", sessionDate: PRIOR, availableAt: priorBounds.close, price, source: "Yahoo 1d close", isProxy: true });

test("production source: stated wins and the live Yahoo value rides as an alternative", async () => {
  const resolved = await productionSettlementSource(storeOf([row("trader_stated", 7413.25)]), async () => yahooQuote(7415.25))("MES", PRIOR);
  assert.equal(resolved?.price, 7413.25);
  assert.equal(resolved?.source, "Trader stated settlement");
  assert.deepEqual(resolved?.alternatives, [{ source: "Yahoo 1d close", price: 7415.25 }]);
});

test("production source: CME wins and the live Yahoo value rides as an alternative", async () => {
  const resolved = await productionSettlementSource(storeOf([row("cme", 7197.25)]), async () => yahooQuote(7199.5))("MES", PRIOR);
  assert.equal(resolved?.source, "CME settlement");
  assert.deepEqual(resolved?.alternatives, [{ source: "Yahoo 1d close", price: 7199.5 }]);
});

test("production source: stated winner carries CME then Yahoo alternatives, in precedence order", async () => {
  const resolved = await productionSettlementSource(storeOf([row("cme", 7197.25), row("trader_stated", 7190)]), async () => yahooQuote(7199.5))("MES", PRIOR);
  assert.equal(resolved?.price, 7190);
  assert.deepEqual(resolved?.alternatives, [
    { source: "CME settlement", price: 7197.25 },
    { source: "Yahoo 1d close", price: 7199.5 },
  ]);
});

test("production source: a stored yahoo_1d row is the Yahoo quote — the live fallback is not consulted", async () => {
  const fallback = async (): Promise<SettlementQuote | null> => { throw new Error("fallback must not be consulted"); };
  const resolved = await productionSettlementSource(storeOf([row("trader_stated", 7413.25), row("yahoo_1d", 7415.25)]), fallback)("MES", PRIOR);
  assert.equal(resolved?.price, 7413.25);
  assert.deepEqual(resolved?.alternatives, [{ source: "Yahoo 1d close", price: 7415.25 }]);
  const yahooOnly = await productionSettlementSource(storeOf([row("yahoo_1d", 7415.25)]), fallback)("MES", PRIOR);
  assert.equal(yahooOnly?.price, 7415.25);
  assert.equal(yahooOnly?.source, "Yahoo 1d close");
  assert.equal(yahooOnly?.isProxy, true);
  assert.equal(yahooOnly?.alternatives, undefined);
});

test("production source: a fallback that throws contributes nothing", async () => {
  const fallback = async (): Promise<SettlementQuote | null> => { throw new Error("yahoo down"); };
  const resolved = await productionSettlementSource(storeOf([row("trader_stated", 7413.25)]), fallback)("MES", PRIOR);
  assert.equal(resolved?.price, 7413.25);
  assert.equal(resolved?.alternatives, undefined);
});
