import assert from "node:assert/strict";
import { test } from "node:test";
import { readArchiveCandles, mergeArchiveAndYahoo } from "../market-data/archive.ts";
import type { ArchiveCandleRow, ArchiveClientLike, ArchiveQueryLike } from "../market-data/archive.ts";
import { observeTrade, validateTradeAgainstBars } from "../trade-bar-validation.ts";
import { deriveTrade, fromLegacy } from "../trade-document.ts";
import { calculateExitEfficiency } from "../exit-efficiency.ts";
import { excursions, normalizeTrade, tradePnl, tradePoints } from "../trades.ts";
import type { Candle } from "../trades.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { dayStats, runningStats } from "../selectors.ts";
import { formatMoney, formatPrice } from "../format.ts";
import { formatDateTime } from "../time.ts";
import { rStripInputFromTrade } from "../rstrip.ts";

const minute = 60_000;
const bar = (time: number, price: number, volume = 1): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume });

function archiveRow(time: number, source: string, price: number) {
  return { symbol: "MES=F", timeframe: "1m", ts: new Date(time).toISOString(), open: price, high: price + 1, low: price - 1, close: price, volume: 5, source };
}

function archiveClient(rows: ArchiveCandleRow[]): ArchiveClientLike {
  const query: ArchiveQueryLike = {
    select: () => query, in: () => query, eq: () => query, gte: () => query, lte: () => query,
    lt: () => query, order: () => query, range: () => query,
    then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  return { from: () => ({ select: () => query }) };
}

test("archive source precedence is deterministic at overlapping timestamps", async () => {
  const time = Date.parse("2026-11-23T15:00:00Z");
  const parsed = await readArchiveCandles({ symbol: "MES", timeframe: "1m", from: new Date(time), to: new Date(time) }, { client: archiveClient([
    archiveRow(time, "yahoo", 7000),
    archiveRow(time, "databento", 7001),
    archiveRow(time, "yahoo", 7002),
  ]) });
  assert.ok(parsed);
  assert.deepEqual(parsed.sources, ["databento"]);
  assert.equal(parsed.candles[0].open, 7001);

  const archive = [bar(time, 7100)];
  const yahoo = [bar(time, 7000), bar(time + minute, 7002)];
  assert.deepEqual(mergeArchiveAndYahoo(archive, yahoo), [archive[0], yahoo[1]]);
});

test("partial-session evidence stays partial and unavailable measurements stay null", () => {
  const entry = Date.parse("2026-11-23T15:00:00Z");
  const exit = entry + 4 * minute;
  const trade = normalizeTrade({ id: "partial-truth", symbol: "MES", direction: "LONG", quantity: 1,
    entry_time: new Date(entry).toISOString(), exit_time: new Date(exit).toISOString(),
    entry_price: 7000, exit_price: 7001, stop_loss_price: 6995 });
  const sparse = [bar(entry, 7000), bar(entry + 2 * minute, 7001), bar(exit, 7001)];

  const validation = validateTradeAgainstBars(trade, sparse);
  assert.equal(validation.coverage, "partial");
  const measured = excursions(trade, sparse);
  assert.ok(measured);
  assert.equal(measured.coverage, "partial");
  assert.notEqual(measured.maePrice, 0);
  assert.notEqual(measured.mfePrice, 0);

  const missing = validateTradeAgainstBars(trade, []);
  assert.equal(missing.coverage, "missing");
  assert.equal(excursions(trade, []), null);
  assert.equal(tradePnl(trade), 5);
  assert.equal(dayStats([trade]).gross, 5);
  assert.equal(runningStats([trade], "2026-11-24T00:00:00Z").overall.grossPnl, 5);
});

test("money and timestamps retain the same underlying trade identity across journal and display", () => {
  const trade = normalizeTrade({ id: "identity", symbol: "MES", direction: "LONG", quantity: 2,
    entry_time: "2026-11-23T15:00:00Z", exit_time: "2026-11-23T15:05:00Z",
    entry_price: 7000, exit_price: 7001, stop_loss_price: 6995 });
  const parsed = parseBackupFile(JSON.stringify(buildBackup([trade])));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const restored = parsed.trades[0];
  assert.equal(restored.entry_time, trade.entry_time);
  assert.equal(restored.exit_time, trade.exit_time);
  assert.equal(tradePnl(restored), 10);
  assert.equal(formatMoney(tradePnl(restored)), "+$10.00");
  assert.equal(formatPrice(restored.entry_price, restored.symbol), "7000.00");
  assert.equal(formatDateTime(restored.entry_time, "UTC"), "Nov 23, 15:00 UTC");
  assert.equal(dayStats([restored]).gross, runningStats([restored], "2026-11-24T00:00:00Z").overall.grossPnl);
});

test("BF-2: candle excursions agree across record and ledger paths when execution exceeds the measured range", () => {
  const entry = Date.parse("2026-11-23T15:00:00Z");
  const exit = entry + 3 * minute;
  for (const [direction, exitPrice, maePrice, mfePrice] of [
    ["LONG", 120, 99, 105], ["LONG", 80, 99, 105], ["SHORT", 80, 105, 99],
  ] as const) {
    const trade = normalizeTrade({ id: "bf-2", symbol: "MES", direction, quantity: 1,
      entry_time: new Date(entry).toISOString(), exit_time: new Date(exit).toISOString(),
      entry_price: 100, exit_price: exitPrice });
    const candles = [bar(entry, 100), bar(entry + minute, 100), bar(entry + 2 * minute, 104), bar(exit, exitPrice)];
    const ledger = deriveTrade(fromLegacy(trade));
    const measured = excursions(trade, candles);
    assert.deepEqual(measured, { maePrice, mfePrice, coverage: "complete" });
    assert.deepEqual(observeTrade(ledger, candles).excursions, measured);
    assert.equal(observeTrade(ledger, [candles[0], candles[3]]).excursions, null);
    const strip = rStripInputFromTrade(trade, measured);
    assert.deepEqual([strip.exit, strip.maePrice, strip.mfePrice], [exitPrice, maePrice, mfePrice]);
    if (direction === "LONG" && exitPrice === 120) {
      assert.equal(tradePoints(trade), 20);
      const efficiency = calculateExitEfficiency(trade, mfePrice - trade.entry_price);
      assert.equal(efficiency?.realizedPoints, 20);
      assert.equal(efficiency?.mfePoints, 5);
      assert.equal(efficiency?.efficiencyPercent, null);
      assert.match(efficiency?.summary ?? "", /candles showed/);
    }
  }
});
