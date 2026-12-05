import { NextRequest, NextResponse } from "next/server";
import { expectedInsideBarTimes, FUTURES_SPECS, TIMEFRAME_MINUTES } from "@/lib/trades";
import { sessionCloseUtc } from "@/lib/session";
import type { Candle, Timeframe } from "@/lib/trades";
import { YahooFinanceProvider } from "@/lib/market-data/yahoo";
import { mergeArchiveAndYahoo, readArchiveCandles } from "@/lib/market-data/archive";
import { coversTradeWindow, openTradeWindowCoverage, tradeWindowCoverage } from "@/lib/market-data/coverage";
import { noCandlesResponse, windowInFuture } from "@/lib/market-data/outcome";

export const runtime = "nodejs";

const provider = new YahooFinanceProvider();
const DAY_MS = 86_400_000;

// Finest first. Yahoo serves 1m for 30 days, 5m for 60 and 1h for 730 (docs/10 §2), so an older
// trade degrades to the best timeframe still available and the UI says which one it got (B-11).
const ATTEMPTS: Array<{ timeframe: Timeframe; padHours: number }> = [
  { timeframe: "1m", padHours: 15 },
  { timeframe: "5m", padHours: 15 },
  { timeframe: "1h", padHours: 72 },
];

/** Longest day-mode window: one calendar day plus slack for a DST change. */
const MAX_RANGE_MS = 26 * 3_600_000;
/** Longest daily-bars window: the settlement pick looks 10 days back and 4 forward (LV-02). */
const MAX_DAILY_RANGE_MS = 40 * DAY_MS;

function yahooRetentionMs(timeframe: Timeframe): number {
  if (timeframe === "1m") return 30 * DAY_MS;
  if (timeframe === "5m" || timeframe === "15m") return 60 * DAY_MS;
  return 730 * DAY_MS;
}

/** Whether missing bars before or after archive coverage sit inside Yahoo's retention window. */
function missingEdgeBounds(
  candles: readonly Candle[],
  fromMs: number,
  toMs: number,
  timeframe: Timeframe,
  symbol: string,
  nowMs: number,
): { needsYahoo: boolean; fetchFrom: number; fetchTo: number } {
  if (candles.length === 0) return { needsYahoo: true, fetchFrom: fromMs, fetchTo: toMs };
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const retention = yahooRetentionMs(timeframe);
  const firstBar = candles[0].time;
  const lastBar = candles[candles.length - 1].time;
  const headMissing = fromMs < firstBar
    && expectedInsideBarTimes(fromMs, firstBar, barMs, symbol).some((t) => nowMs - t <= retention);
  const tailFrom = lastBar + barMs;
  const tailMissing = tailFrom < toMs
    && expectedInsideBarTimes(tailFrom, toMs, barMs, symbol).some((t) => nowMs - t <= retention);
  if (!headMissing && !tailMissing) return { needsYahoo: false, fetchFrom: 0, fetchTo: 0 };
  return {
    needsYahoo: true,
    fetchFrom: headMissing ? fromMs : tailFrom,
    fetchTo: tailMissing ? toMs : firstBar,
  };
}

function combineSource(archiveLabel: string, archiveCount: number, yahooCount: number): string {
  if (archiveCount > 0 && yahooCount > 0) return `${archiveLabel} + Yahoo Finance`;
  return archiveCount > 0 ? archiveLabel : "Yahoo Finance";
}

/** No candles: a future window (200, empty), nothing served (404), or a real upstream failure (502). */
function noCandles(reason: Parameters<typeof noCandlesResponse>[0]) {
  const { status, body } = noCandlesResponse(reason);
  return NextResponse.json(body, { status });
}

function withCoverage(candles: Candle[], timeframe: Timeframe, entryMs: number, exitMs: number | null, symbol: string) {
  const coverage = exitMs == null
    ? openTradeWindowCoverage(candles, entryMs, timeframe)
    : tradeWindowCoverage(candles, entryMs, exitMs, timeframe, symbol);
  return { candles, coverage, partial: coverage.status !== "complete", missingBars: coverage.missingInside.length };
}

/** One attempt. A failure on one timeframe is remembered, not fatal: the next timeframe is still tried. */
async function fetchAttempt(query: Parameters<YahooFinanceProvider["getCandles"]>[0], failed: { any: boolean }): Promise<Candle[]> {
  try {
    return await provider.getCandles(query);
  } catch {
    failed.any = true;
    return [];
  }
}

export async function GET(request: NextRequest) {
  const symbol = request.nextUrl.searchParams.get("symbol")?.toUpperCase();
  const entry = request.nextUrl.searchParams.get("entry");
  const exit = request.nextUrl.searchParams.get("exit");
  const rangeFrom = request.nextUrl.searchParams.get("from");
  // Day mode (docs/20 §2.2): the bars of one window, so the entry form can find the fill from the
  // prices. No trade to anchor yet, so any non-empty window is an answer, finest timeframe first.
  if (symbol && FUTURES_SPECS[symbol] && rangeFrom != null) {
    const from = Date.parse(rangeFrom);
    const requestedTo = Date.parse(request.nextUrl.searchParams.get("to") ?? "");
    const daily = request.nextUrl.searchParams.get("timeframe") === "1d";
    if (!Number.isFinite(from) || !Number.isFinite(requestedTo) || requestedTo <= from || requestedTo - from > (daily ? MAX_DAILY_RANGE_MS : MAX_RANGE_MS)) {
      return NextResponse.json({ error: "The range is invalid" }, { status: 400 });
    }
    const now = Date.now();
    if (windowInFuture(from, now)) return noCandles("future");
    const to = Math.min(requestedTo, now);
    const ticker = provider.resolveProviderSymbol(symbol);
    const failed = { any: false };
    // Daily bars (LV-02): the settlement pick reads Yahoo's 1d series, whose window spans days,
    // not hours. No archive holds daily bars, so the provider is asked directly.
    if (daily) {
      let candles: Candle[] = [];
      try {
        candles = await provider.getTickerDailyCandles(ticker, { from: new Date(from), to: new Date(to) });
      } catch {
        failed.any = true;
      }
      if (candles.length) return NextResponse.json({ candles, source: "Yahoo Finance", ticker, baseTimeframe: "1d" });
      return noCandles(failed.any ? "upstream" : "no-data");
    }
    for (const { timeframe } of ATTEMPTS) {
      const archive = await readArchiveCandles({ symbol, timeframe, from: new Date(from), to: new Date(to) });
      const archiveCandles = archive?.candles ?? [];
      if (archiveCandles.length > 0) {
        const edge = missingEdgeBounds(archiveCandles, from, to, timeframe, symbol, now);
        if (!edge.needsYahoo) {
          return NextResponse.json({ candles: archiveCandles, source: archive!.sourceLabel, ticker, baseTimeframe: timeframe });
        }
        const yahooCandles = await fetchAttempt({ symbol, timeframe, from: new Date(edge.fetchFrom), to: new Date(edge.fetchTo) }, failed);
        const merged = mergeArchiveAndYahoo(archiveCandles, yahooCandles);
        const source = combineSource(archive!.sourceLabel, archiveCandles.length, yahooCandles.length);
        return NextResponse.json({ candles: merged, source, ticker, baseTimeframe: timeframe });
      }
      const candles = await fetchAttempt({ symbol, timeframe, from: new Date(from), to: new Date(to) }, failed);
      if (candles.length) return NextResponse.json({ candles, source: "Yahoo Finance", ticker, baseTimeframe: timeframe });
    }
    return noCandles(failed.any ? "upstream" : "no-data");
  }
  if (!symbol || !FUTURES_SPECS[symbol] || !entry) {
    return NextResponse.json({ error: "A supported symbol and entry are required" }, { status: 400 });
  }

  const entryTime = Date.parse(entry);
  // No exit is an open trade (R-03c). A present exit must still be valid and after the entry.
  const exitTime = exit == null ? null : Date.parse(exit);
  if (!Number.isFinite(entryTime) || (exitTime != null && (!Number.isFinite(exitTime) || exitTime <= entryTime))) {
    return NextResponse.json({ error: "The trade time range is invalid" }, { status: 400 });
  }

  // A trade dated in the future has no bars yet: a calm empty answer, and Yahoo is not asked (issue: 502 on QA data).
  const now = Date.now();
  if (windowInFuture(entryTime, now)) return noCandles("future");
  const ticker = provider.resolveProviderSymbol(symbol);
  const failed = { any: false };
  if (exitTime == null) {
    // Open trade: from 15 hours before the entry to now, and only the entry bar is required.
    const to = new Date(now);
    let best: { candles: Candle[]; source: string; timeframe: Timeframe } | null = null;
    for (const { timeframe, padHours } of ATTEMPTS) {
      const from = new Date(entryTime - padHours * 3_600_000);
      const archive = await readArchiveCandles({ symbol, timeframe, from, to });
      const archiveCandles = archive?.candles ?? [];
      if (openTradeWindowCoverage(archiveCandles, entryTime, timeframe).entryBar) {
        const edge = missingEdgeBounds(archiveCandles, from.getTime(), now, timeframe, symbol, now);
        if (!edge.needsYahoo) {
          return NextResponse.json({ ...withCoverage(archiveCandles, timeframe, entryTime, null, symbol), source: archive!.sourceLabel, ticker, baseTimeframe: timeframe });
        }
        const yahooCandles = await fetchAttempt({ symbol, timeframe, from: new Date(edge.fetchFrom), to: new Date(edge.fetchTo) }, failed);
        const merged = mergeArchiveAndYahoo(archiveCandles, yahooCandles);
        const source = combineSource(archive!.sourceLabel, archiveCandles.length, yahooCandles.length);
        return NextResponse.json({ ...withCoverage(merged, timeframe, entryTime, null, symbol), source, ticker, baseTimeframe: timeframe });
      }
      const yahooCandles = await fetchAttempt({ symbol, timeframe, from, to }, failed);
      const candles = mergeArchiveAndYahoo(archiveCandles, yahooCandles);
      if (candles.length > 0) {
        const source = combineSource(archive?.sourceLabel ?? "", archiveCandles.length, yahooCandles.length);
        const coverage = openTradeWindowCoverage(candles, entryTime, timeframe);
        if (!best) best = { candles, source, timeframe };
        if (coverage.entryBar) return NextResponse.json({ ...withCoverage(candles, timeframe, entryTime, null, symbol), source, ticker, baseTimeframe: timeframe });
      }
    }
    if (best) return NextResponse.json({ ...withCoverage(best.candles, best.timeframe, entryTime, null, symbol), source: best.source, ticker, baseTimeframe: best.timeframe });
    return noCandles(failed.any ? "upstream" : "no-data");
  }

  let best: { candles: Candle[]; source: string; timeframe: Timeframe } | null = null;
  for (const { timeframe, padHours } of ATTEMPTS) {
    const from = new Date(entryTime - padHours * 3_600_000);
    // Evening-session exits can be more than 15 hours before their assigned session close.
    // Include one full bar beyond 17:00 ET because Yahoo's period2 is an exclusive boundary.
    const closeCoverage = sessionCloseUtc(exitTime) + TIMEFRAME_MINUTES[timeframe] * 60_000;
    const to = new Date(Math.max(exitTime + padHours * 3_600_000, closeCoverage));

    const archive = await readArchiveCandles({ symbol, timeframe, from, to });
    const archiveCandles = archive?.candles ?? [];
    if (coversTradeWindow(archiveCandles, entryTime, exitTime, timeframe, symbol)) {
      return NextResponse.json({ ...withCoverage(archiveCandles, timeframe, entryTime, exitTime, symbol), source: archive!.sourceLabel, ticker, baseTimeframe: timeframe });
    }

    const yahooCandles = await fetchAttempt({ symbol, timeframe, from, to }, failed);
    const candles = mergeArchiveAndYahoo(archiveCandles, yahooCandles);
    const source = combineSource(archive?.sourceLabel ?? "", archiveCandles.length, yahooCandles.length);
    // Preserve finer data when available, but try coarser intervals for stronger boundary coverage.
    if (coversTradeWindow(candles, entryTime, exitTime, timeframe, symbol)) {
      return NextResponse.json({ ...withCoverage(candles, timeframe, entryTime, exitTime, symbol), source, ticker, baseTimeframe: timeframe });
    }
    if (candles.length > 0 && !best) best = { candles, source, timeframe };
  }
  if (best) return NextResponse.json({ ...withCoverage(best.candles, best.timeframe, entryTime, exitTime, symbol), source: best.source, ticker, baseTimeframe: best.timeframe });
  return noCandles(failed.any ? "upstream" : "no-data");
}
