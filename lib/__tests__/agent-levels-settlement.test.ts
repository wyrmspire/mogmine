import test from "node:test";
import assert from "node:assert/strict";
import { buildAgentLevels } from "../agent/levels.ts";
import type { LevelsCandleSource, LevelsSettlementSource } from "../agent/levels.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { settlementQuoteFromDailyBars } from "../agent/settlement.ts";

const M = 60_000;
const sessionDate = "2026-11-12";
const priorDate = previousRegularSessionDate(sessionDate);
const prior = equityIndexSessionBounds(priorDate);
const today = equityIndexSessionBounds(sessionDate);
const flat = (from: number, to: number, price = 7600): Candle[] => {
  const out: Candle[] = [];
  for (let time = from; time < to; time += M) out.push({ time, open: price, high: price, low: price, close: price, volume: 1 });
  return out;
};
const commands = { listFiltered: async () => ({ ok: true, value: [] }) } as unknown as JournalCommands;
function sourceOf(bars: readonly Candle[]): LevelsCandleSource {
  return async (_symbol, from, to) => ({ bars: bars.filter((bar) => bar.time >= from && bar.time < to), provider: "yahoo_finance" });
}
function quote(price = 7640.5) {
  return { symbol: "MES" as const, sessionDate: priorDate, availableAt: prior.close, price, source: "Yahoo 1d close", isProxy: true };
}
function barsWithRange(gap = false) {
  let bars = [...flat(prior.open, prior.close), ...flat(today.open, today.close)];
  bars = bars.map((bar) => bar.time === prior.open + 60 * M ? { ...bar, high: 7671.5 } : bar);
  bars = bars.map((bar) => bar.time === prior.open + 120 * M ? { ...bar, low: 7547.5 } : bar);
  return gap ? bars.filter((bar) => bar.time !== prior.open + 180 * M) : bars;
}
async function read(settlement: LevelsSettlementSource | null, asOf = "2026-11-12T14:31:00Z", bars = barsWithRange()) {
  const result = await buildAgentLevels({ symbol: "MES", sessionDate, asOfIso: asOf }, commands, sourceOf(bars), undefined, settlement);
  assert.equal(result.ok, true);
  return result.value;
}

test("settlement supplies PDC and floor pivots at both cutoffs", async () => {
  for (const asOfIso of ["2026-11-12T14:31:00Z", "2026-11-12T21:59:00Z"]) {
    const result = await read(async () => quote(), asOfIso);
    const values = Object.fromEntries(result.computed.filter((x) => ["pdc", "pp", "r1", "s1", "r2", "s2"].includes(x.key)).map((x) => [x.key, x.value]));
    assert.deepEqual(values, { pdc: 7640.5, pp: 7619.75, r1: 7692.25, s1: 7568.25, r2: 7743.75, s2: 7495.75 });
  }
});

test("missing or failed settlement is withheld without failing the read", async () => {
  for (const source of [null, async () => null, async () => { throw new Error("upstream"); }]) {
    const result = await read(source as LevelsSettlementSource | null);
    assert.equal(result.computed.some((x) => x.key === "pdh_globex"), true);
    assert.deepEqual(result.withheld.filter((x) => ["pdc", "pp", "r1", "s1", "r2", "s2"].includes(x.key)), ["pdc", "pp", "r1", "s1", "r2", "s2"].map((key) => ({ key, label: key.toUpperCase(), reason: "no-settlement", window: "prior session", missing_bars: 0 })));
  }
});

test("settlement remains computed while incomplete prior bars withhold pivots", async () => {
  const result = await read(async () => quote(), "2026-11-12T14:31:00Z", barsWithRange(true));
  assert.equal(result.computed.find((x) => x.key === "pdc")?.value, 7640.5);
  assert.deepEqual(result.withheld.filter((x) => ["pp", "r1", "s1", "r2", "s2"].includes(x.key)).map((x) => x.reason), ["gaps", "gaps", "gaps", "gaps", "gaps"]);
});

test("daily picker uses the Globex start-date Yahoo label", () => {
  const bars: Candle[] = ["2026-11-09", "2026-11-10", "2026-11-11"].map((date, i) => ({ time: Date.parse(`${date}T12:00:00Z`), open: 1, high: 1, low: 1, close: i === 1 ? 7640.5 : 1, volume: 1 }));
  const picked = settlementQuoteFromDailyBars(bars, "MES", "2026-11-11");
  assert.equal(picked?.price, 7640.5);
  assert.equal(picked?.availableAt, prior.close);
  assert.equal(settlementQuoteFromDailyBars(bars.slice(0, 1), "MES", "2026-11-11"), null);
});
