// docs/42 gap 3: multi-timeframe causal alignment. One decision_at; each
// timeframe states closed vs forming honestly, the archived containing bar
// (future-tainted OHLC) never renders, and the forming bar is synthesized
// from closed 1m bars or refused can't-tell.
import test from "node:test";
import assert from "node:assert/strict";
import { createCandleLoader } from "../agent/candles.ts";
import { buildChart } from "../chart-svg/pipeline.ts";
import { alignDecision, cutBarsAtDecision, partialBarFromMinutes } from "../scenario/causal-alignment.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle } from "../trades.ts";

const T = (iso: string) => Date.parse(iso);
const bar = (iso: string, open: number, close: number, volume = 100): Candle => ({
  time: T(iso), open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume,
});

test("alignment: one decision, per-timeframe closed/forming state", () => {
  const [m15, m5, m1] = alignDecision("2026-11-23T15:07:00Z", ["15m", "5m", "1m"]);
  assert.equal(m15.state, "forming");
  assert.equal(m15.elapsedMinutes, 7);
  assert.equal(m15.barStart, "2026-11-23T15:00:00.000Z");
  assert.equal(m15.knownThrough, "2026-11-23T15:00:00.000Z");
  assert.deepEqual(m15.chartFields, { decision_at: "2026-11-23T15:07:00.000Z", forming_bar_elapsed_minutes: 7 });
  assert.equal(m5.state, "forming");
  assert.equal(m5.elapsedMinutes, 2);
  assert.equal(m1.state, "closed", "decision on the minute: the 1m bar ending there is knowable");
  assert.deepEqual(m1.chartFields, { decision_at: "2026-11-23T15:07:00.000Z" });
  const [closed15] = alignDecision("2026-11-23T15:15:00Z", ["15m"]);
  assert.equal(closed15.state, "closed");
  assert.equal(closed15.knownThrough, "2026-11-23T15:15:00.000Z");
});

test("cut: containing and future bars drop, closed bars stay", () => {
  const bars = [bar("2026-11-23T14:45:00Z", 6000, 6001), bar("2026-11-23T15:00:00Z", 6001, 6010), bar("2026-11-23T15:15:00Z", 6010, 6020)];
  const cut = cutBarsAtDecision(bars, "15m", T("2026-11-23T15:07:00Z"));
  assert.deepEqual(cut.bars.map((b) => b.time), [T("2026-11-23T14:45:00Z")]);
  assert.equal(cut.droppedContaining, true);
  assert.equal(cut.droppedFuture, 1);
  const boundary = cutBarsAtDecision(bars, "15m", T("2026-11-23T15:15:00Z"));
  assert.equal(boundary.bars.length, 2, "bar ending at the decision is knowable");
  assert.equal(boundary.droppedContaining, false);
});

test("partial bar: synthesized from closed minutes only; gaps are can't-tell", () => {
  const minutes = Array.from({ length: 7 }, (_, i) => bar(`2026-11-23T15:0${i}:00Z`, 6000 + i, 6000.5 + i, 10));
  const partial = partialBarFromMinutes(minutes, "15m", T("2026-11-23T15:07:00Z"), "MES");
  assert.ok(partial.ok);
  assert.equal(partial.minutesUsed, 7);
  assert.deepEqual(
    { time: partial.bar.time, open: partial.bar.open, close: partial.bar.close, volume: partial.bar.volume },
    { time: T("2026-11-23T15:00:00Z"), open: 6000, close: 6006.5, volume: 70 },
  );
  const gapped = partialBarFromMinutes(minutes.filter((_, i) => i !== 3), "15m", T("2026-11-23T15:07:00Z"), "MES");
  assert.equal(gapped.ok, false);
  if (!gapped.ok) assert.match(gapped.reason, /15:03.*missing/);
  assert.equal(partialBarFromMinutes(minutes, "15m", T("2026-11-23T15:15:00Z"), "MES").ok, false, "boundary: no forming bar");
  assert.equal(partialBarFromMinutes([], "1m", T("2026-11-23T15:07:30Z"), "MES").ok, false, "sub-minute forming can't be told from 1m bars");
});

// ---- pipeline: the API path inherits the same honesty (CLI wrapping it too) ----

const REAL = new YahooFinanceProvider();
function loaderFor(byTimeframe: Record<string, Candle[]>) {
  const provider: MarketDataProvider = {
    name: "yahoo_finance",
    resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s),
    supportsTickData: () => false,
    async getCandles(query) { return (byTimeframe[query.timeframe] ?? []).map((b) => ({ ...b })); },
  };
  return createCandleLoader({ provider, now: () => T("2026-12-01T12:00:00Z") });
}
const WHO = { userId: "u1", tokenId: "tok", db: null as never };
const HTF = [
  bar("2026-11-23T14:30:00Z", 5990, 5992), bar("2026-11-23T14:45:00Z", 5992, 5994),
  // Archived containing bar: final close 6050 is minutes after the decision — must never render.
  bar("2026-11-23T15:00:00Z", 5994, 6050), bar("2026-11-23T15:15:00Z", 6050, 6060),
];
const MINUTES = Array.from({ length: 7 }, (_, i) => bar(`2026-11-23T15:0${i}:00Z`, 5994 + i * 0.25, 5994.25 + i * 0.25, 10));
const DOC = {
  symbol: "MES", timeframe: "15m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T15:30:00Z",
  width: 800, height: 420, layers: { candles: true }, decision_at: "2026-11-23T15:07:00Z",
};

test("pipeline: decision_at drops containing+future bars; forming bar is the synthesized partial", async () => {
  const built = await buildChart({ raw: { ...DOC, forming_bar_elapsed_minutes: 7 }, who: WHO, loader: loaderFor({ "15m": HTF, "1m": MINUTES }), lookups: {} });
  assert.ok(built.ok, built.ok ? "" : built.message);
  assert.equal(built.bars, 3, "two closed + synthesized partial");
  assert.match(built.svg, /class="forming-bar" data-elapsed-minutes="7"/);
  assert.match(built.svg, /forming 7m\/15m/);
  assert.doesNotMatch(built.svg, /6,?050|6,?060/, "archived future prices never reach the card");
});

test("pipeline: closed-only card, elapsed mismatch and minute gaps refused", async () => {
  const closedOnly = await buildChart({ raw: { ...DOC }, who: WHO, loader: loaderFor({ "15m": HTF, "1m": MINUTES }), lookups: {} });
  assert.ok(closedOnly.ok);
  assert.equal(closedOnly.bars, 2);
  assert.doesNotMatch(closedOnly.svg, /forming/);

  const mismatch = await buildChart({ raw: { ...DOC, forming_bar_elapsed_minutes: 3 }, who: WHO, loader: loaderFor({ "15m": HTF, "1m": MINUTES }), lookups: {} });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.match(mismatch.message, /offset inside its 15m bar \(7\)/);

  const gapped = await buildChart({
    raw: { ...DOC, forming_bar_elapsed_minutes: 7 }, who: WHO,
    loader: loaderFor({ "15m": HTF, "1m": MINUTES.filter((_, i) => i !== 2) }), lookups: {},
  });
  assert.equal(gapped.ok, false);
  if (!gapped.ok) assert.match(gapped.message, /can't be told/);
});

test("pipeline: canonical levels resolve at the decision, not chart end", async () => {
  let asOf = "";
  const built = await buildChart({
    raw: { ...DOC, level_keys: ["pdh_globex"] }, who: WHO,
    loader: loaderFor({ "15m": HTF, "1m": MINUTES }),
    lookups: {
      resolveLevels: async (q: { asOfIso: string }) => {
        asOf = q.asOfIso;
        return { computed: [{ key: "pdh_globex", label: "PDH", value: 6000 }], withheld: [] } as never;
      },
    },
  });
  assert.ok(built.ok, built.ok ? "" : built.message);
  assert.equal(asOf, "2026-11-23T15:07:00.000Z");
});
