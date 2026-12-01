import test from "node:test";
import assert from "node:assert";
import { readArchiveCandles, resolveArchiveSymbols, mergeArchiveAndYahoo } from "../market-data/archive.ts";
import { tradeWindowCoverage } from "../market-data/coverage.ts";
import { tradeLevels, tradeLevelWindows } from "../chart-levels.ts";
import { runTradeCheck } from "../agent/trade-check.ts";
import { buildAgentSessionModel } from "../agent/session.ts";
import { deriveTrade, fromLegacy } from "../trade-document.ts";

test("archive symbol resolution preserves OD-15 MES=F without ES=F fallback", () => {
  const res = resolveArchiveSymbols("MES");
  assert.strictEqual(res.canonical, "MES");
  assert.deepStrictEqual(res.symbols, ["MES=F", "MES"]);
});

test("mergeArchiveAndYahoo cleanly merges archive and yahoo bars", () => {
  const archive = [{ time: 1000, open: 10, high: 12, low: 9, close: 11, volume: 100 }];
  const yahoo = [{ time: 2000, open: 11, high: 13, low: 10, close: 12, volume: 150 }];
  const merged = mergeArchiveAndYahoo(archive, yahoo);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(merged[0].time, 1000);
  assert.strictEqual(merged[1].time, 2000);
});
