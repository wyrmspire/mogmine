// Wave 25 Lane C — cross-surface settlement truth. The 2026-12-04 shakedown demonstrated the split
// live: for the Dec 3 session, /levels reported PDC 7413.25 (a trader-stated settlement on record)
// while a rendered chart drew PDC 7415.25 (the Yahoo-only resolver). This test rebuilds that exact
// situation with the shakedown's numbers and pins both surfaces to the stated value: the render
// path, composed with the production settlement chain (stated > CME > Yahoo) exactly as the
// charts/render route now wires it, must draw the same PDC /levels reports — and /levels must
// surface the losing Yahoo value as an alternative with its delta.
import test from "node:test";
import assert from "node:assert/strict";
import { buildAgentLevels } from "../agent/levels.ts";
import type { LevelsCandleSource, LevelsSettlementSource } from "../agent/levels.ts";
import { productionSettlementSource } from "../agent/production-settlement-source.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { buildChart } from "../chart-svg/pipeline.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle } from "../trades.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { SettlementQuote } from "../levels.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const OWNER = "00000000-0000-4000-8000-00000000000a";
const SESSION = "2026-11-23";
const PRIOR = previousRegularSessionDate(SESSION);
const priorBounds = equityIndexSessionBounds(PRIOR);
const todayBounds = equityIndexSessionBounds(SESSION);
const STATED = 7413.25;
const YAHOO = 7415.25;

const M2 = 60_000;
const flatBars = (from: number, to: number, price = 7200): Candle[] => {
  const out: Candle[] = [];
  for (let time = from; time < to; time += M2) out.push({ time, open: price, high: price, low: price, close: price, volume: 1 });
  return out;
};
const allBars = [...flatBars(priorBounds.open, priorBounds.close), ...flatBars(todayBounds.open, todayBounds.close)];
const candleSource: LevelsCandleSource = async (_symbol, from, to) => ({ bars: allBars.filter((bar) => bar.time >= from && bar.time < to), provider: "databento" });
const noCommands = { listFiltered: async () => ({ ok: true, value: [] }) } as unknown as JournalCommands;

const REAL = new YahooFinanceProvider();
function provider(bars: Candle[]): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { return bars.map((b) => ({ ...b })); } };
}
const loaderFor = (bars: Candle[]) => createCandleLoader({ provider: provider(bars), now: () => Date.parse("2026-12-01T12:00:00.000Z") });

// The shakedown's store: one trader-stated row for the prior session, nothing else. Yahoo exists
// only through the live fallback — the composition the payload used to drop on the floor.
const statedStore = {
  getSettlements: async () => [
    { symbol: "MES=F" as const, sessionDate: PRIOR, contract: null, settle: STATED, source: "trader_stated" as const, statedBy: "owner-1", publishedAt: null },
  ],
  putSettlement: async () => {},
};
const yahooFallback: LevelsSettlementSource = async () => ({ symbol: "MES", sessionDate: PRIOR, availableAt: priorBounds.close, price: YAHOO, source: "Yahoo 1d close", isProxy: true });
const productionSource = productionSettlementSource(statedStore, yahooFallback);

const DOC = { symbol: "MES", timeframe: "1m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:00:00Z", width: 800, height: 420, layers: { levels: [{ key: "pdc" }] } };

async function renderedPdc(settlementSource: LevelsSettlementSource): Promise<number> {
  const built = await buildChart({
    raw: { ...DOC },
    who: { userId: OWNER, tokenId: "tok", db: createFakeSupabase(OWNER) },
    loader: loaderFor(allBars),
    lookups: { settlementSource },
  });
  assert.equal(built.ok, true, built.ok ? "" : built.message);
  const manifest = built.manifest as unknown as { parameters: { layers: { levels: Array<{ price: number; label: string }> } } };
  const levels = manifest.parameters.layers.levels;
  assert.equal(levels.length, 1);
  assert.equal(levels[0].label, "PDC (hindsight)"); // no trade on the document: chart-end resolution, labelled as such
  return levels[0].price;
}

test("cross-surface: /levels and the rendered chart agree on PDC when a stated settlement is on record", async () => {
  const payload = await buildAgentLevels({ symbol: "MES", sessionDate: SESSION, asOfIso: "2026-11-23T14:31:00Z" }, noCommands, candleSource, undefined, productionSource);
  assert.equal(payload.ok, true);
  const levelsPdc = payload.value.computed.find((level) => level.key === "pdc")?.value;
  assert.equal(levelsPdc, STATED);
  // The losing Yahoo value is visible in the same payload, with its delta against the winner.
  assert.deepEqual(payload.value.provenance.settlement?.alternatives, [{ source: "Yahoo 1d close", price: YAHOO, delta_points: 2 }]);

  const chartPdc = await renderedPdc(productionSource);
  assert.equal(chartPdc, levelsPdc);
});

test("cross-surface control: a Yahoo-only source renders the Yahoo PDC, so the pin can tell the split apart", async () => {
  const yahooOnly: LevelsSettlementSource = async () => ({ symbol: "MES", sessionDate: PRIOR, availableAt: priorBounds.close, price: YAHOO, source: "Yahoo 1d close", isProxy: true } satisfies SettlementQuote);
  assert.equal(await renderedPdc(yahooOnly), YAHOO);
});
