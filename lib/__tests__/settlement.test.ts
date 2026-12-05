// LV-02 on the device (Wave 24 Lane C): loadSettlementQuote reads the same daily bar the agent
// source reads, caches the quote under its session date, and resolves to null — never a guess —
// when the daily bars cannot be had.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSettlementQuote, settlementKey } from "../settlement.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";

const DAY = 86_400_000;
const priorDate = previousRegularSessionDate("2026-11-12");
const bounds = equityIndexSessionBounds(priorDate);
const dailyBar = (time: number, close: number): Candle => ({ time, open: close, high: close, low: close, close, volume: 1 });
// Daily bars around the label date; the bar stamped at the prior session's Globex open carries
// the label's calendar date, which is how the LV-02 picker finds it.
const bars = [-2, -1, 0, 1, 2].map((offset) => dailyBar(bounds.open + offset * DAY, [7500, 7550, 7640.5, 7700, 7750][offset + 2]));

test("the labelled daily bar becomes the quote, is cached, and the request window mirrors the agent source", async () => {
  let requestArgs: [string, number, number] | undefined;
  let written: [string, unknown] | undefined;
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined,
    write: async (key, value) => { written = [key, value]; },
    request: async (symbol, from, to) => { requestArgs = [symbol, from, to]; return { candles: bars }; },
  });
  assert.ok(quote);
  assert.equal(quote.price, 7640.5);
  assert.equal(quote.sessionDate, priorDate);
  assert.equal(quote.availableAt, bounds.close);
  assert.equal(quote.source, "Yahoo 1d close");
  assert.equal(quote.isProxy, true);
  assert.deepEqual(requestArgs, ["MES", bounds.open - 10 * DAY, bounds.open + 4 * DAY]);
  assert.deepEqual(written, [settlementKey("MES", priorDate), quote]);
});

test("a cached quote is returned without asking the network", async () => {
  const stored = {
    symbol: "MES" as const, sessionDate: priorDate, availableAt: bounds.close,
    price: 7640.5, source: "Yahoo 1d close", isProxy: false,
  };
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => stored,
    write: async () => { throw new Error("must not write"); },
    request: async () => { throw new Error("must not be called"); },
  });
  // The stored row predates the proxy relabel (isProxy: false); the loader normalizes it on
  // read, because every quote this loader can produce is the Yahoo proxy.
  assert.deepEqual(quote, { ...stored, isProxy: true });
});

test("a failed or label-less load resolves to null and caches nothing", async () => {
  let writes = 0;
  const write = async () => { writes += 1; };
  const failed = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined, write,
    request: async () => { throw new Error("offline"); },
  });
  assert.equal(failed, null);
  const labelLess = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined, write,
    request: async () => ({ candles: [dailyBar(bounds.open + 3 * DAY, 7700)] }),
  });
  assert.equal(labelLess, null);
  assert.equal(writes, 0);
});

test("an unsupported symbol resolves to null without touching the cache or the network", async () => {
  const quote = await loadSettlementQuote("ES", priorDate, {
    read: async () => { throw new Error("must not read"); },
    write: async () => { throw new Error("must not write"); },
    request: async () => { throw new Error("must not be called"); },
  });
  assert.equal(quote, null);
});
