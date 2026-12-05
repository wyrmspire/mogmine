// LV-02 on the device (Wave 24 Lane C; chain deferral Wave 27 Lane C): loadSettlementQuote
// defers to the server chain (trader stated > CME > Yahoo proxy), serves an authoritative
// cached quote without asking again, and picks the Yahoo daily bar itself only when the
// chain cannot answer — labelling that pick the proxy it is, and repairing the label on
// any Yahoo-derived quote an older cache wrote without it. It resolves to null — never a
// guess — when no source can be had.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSettlementQuote, settlementKey } from "../settlement.ts";
import type { SettlementQuote } from "../levels.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";

const DAY = 86_400_000;
const priorDate = previousRegularSessionDate("2026-11-12");
const bounds = equityIndexSessionBounds(priorDate);
const dailyBar = (time: number, close: number): Candle => ({ time, open: close, high: close, low: close, close, volume: 1 });
// Daily bars around the label date; the bar stamped at the prior session's Globex open carries
// the label's calendar date, which is how the LV-02 picker finds it.
const bars = [-2, -1, 0, 1, 2].map((offset) => dailyBar(bounds.open + offset * DAY, [7500, 7550, 7640.5, 7700, 7750][offset + 2]));

const statedQuote: SettlementQuote = {
  symbol: "MES", sessionDate: priorDate, availableAt: bounds.close,
  price: 7638.25, source: "Trader stated settlement", isProxy: false,
};
const chainProxyQuote: SettlementQuote = {
  symbol: "MES", sessionDate: priorDate, availableAt: bounds.close,
  price: 7640.5, source: "Yahoo 1d close", isProxy: true,
};
// A quote cached by the pre-Wave-27 loader: the Yahoo close, wrongly stamped not-a-proxy.
const legacyCachedProxy: SettlementQuote = { ...chainProxyQuote, isProxy: false };

const neverCalled = async (): Promise<never> => { throw new Error("must not be called"); };

test("the chain's quote wins over the daily bars, and is cached", async () => {
  let written: [string, unknown] | undefined;
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined,
    write: async (key, value) => { written = [key, value]; },
    request: neverCalled,
    requestQuote: async (symbol, sessionDate) => {
      assert.equal(symbol, "MES");
      assert.equal(sessionDate, priorDate);
      return statedQuote;
    },
  });
  assert.equal(quote, statedQuote);
  assert.deepEqual(written, [settlementKey("MES", priorDate), statedQuote]);
});

test("an authoritative cached quote is returned without asking the network", async () => {
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => statedQuote,
    write: neverCalled,
    request: neverCalled,
    requestQuote: neverCalled,
  });
  assert.equal(quote, statedQuote);
});

test("a cached Yahoo quote does not end the search: the chain's stated quote replaces it", async () => {
  let written: [string, unknown] | undefined;
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => legacyCachedProxy,
    write: async (key, value) => { written = [key, value]; },
    request: neverCalled,
    requestQuote: async () => statedQuote,
  });
  assert.equal(quote, statedQuote);
  assert.deepEqual(written, [settlementKey("MES", priorDate), statedQuote]);
});

test("with the chain unreachable, a cached proxy quote still serves", async () => {
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => chainProxyQuote,
    write: neverCalled,
    request: neverCalled,
    requestQuote: neverCalled,
  });
  assert.equal(quote, chainProxyQuote);
});

test("the local pick from daily bars is labelled the proxy it is, and the request window mirrors the agent source", async () => {
  let requestArgs: [string, number, number] | undefined;
  let written: [string, unknown] | undefined;
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined,
    write: async (key, value) => { written = [key, value]; },
    request: async (symbol, from, to) => { requestArgs = [symbol, from, to]; return { candles: bars }; },
    requestQuote: async () => null,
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

test("a legacy cached proxy serves repaired once the chain cannot be reached", async () => {
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => legacyCachedProxy,
    write: neverCalled,
    request: neverCalled,
    requestQuote: neverCalled,
  });
  // The stored row predates the proxy relabel (isProxy: false under a Yahoo source); the
  // loader repairs the label on read rather than serving the quote as authoritative.
  assert.deepEqual(quote, { ...legacyCachedProxy, isProxy: true });
});

test("a Yahoo quote answered by the chain is cached and served with its label repaired", async () => {
  let written: [string, unknown] | undefined;
  const quote = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined,
    write: async (key, value) => { written = [key, value]; },
    request: neverCalled,
    // The chain's Yahoo leg, answered without its proxy stamp.
    requestQuote: async () => legacyCachedProxy,
  });
  assert.deepEqual(quote, chainProxyQuote);
  assert.deepEqual(written, [settlementKey("MES", priorDate), chainProxyQuote]);
});

test("a failed or label-less load resolves to null and caches nothing", async () => {
  let writes = 0;
  const write = async () => { writes += 1; };
  const failed = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined, write,
    request: async () => { throw new Error("offline"); },
    requestQuote: async () => null,
  });
  assert.equal(failed, null);
  const labelLess = await loadSettlementQuote("MES", priorDate, {
    read: async () => undefined, write,
    request: async () => ({ candles: [dailyBar(bounds.open + 3 * DAY, 7700)] }),
    requestQuote: async () => null,
  });
  assert.equal(labelLess, null);
  assert.equal(writes, 0);
});

test("an unsupported symbol resolves to null without touching the cache or the network", async () => {
  const quote = await loadSettlementQuote("ES", priorDate, {
    read: neverCalled,
    write: neverCalled,
    request: neverCalled,
    requestQuote: neverCalled,
  });
  assert.equal(quote, null);
});
