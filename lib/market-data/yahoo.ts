import { FUTURES_SPECS, TIMEFRAME_MINUTES } from "../trades.ts";
import type { Candle } from "../trades.ts";
import type { MarketDataProvider, MarketDataQuery } from "./types.ts";
import { isYahooNoData } from "./outcome.ts";

interface YahooChartResponse {
  chart?: {
    error?: { description?: string } | null;
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

const INTERVAL = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "60m" } as const;

/** The trailing range asked when a dated request comes back empty. Yahoo serves at most 8 days of `1m` in one request. */
const TRAILING_RANGE = {
  "1m": { range: "8d", days: 8 },
  "5m": { range: "1mo", days: 28 },
  "15m": { range: "1mo", days: 28 },
  "1h": { range: "1mo", days: 28 },
} as const;

const isFuturesTicker = (ticker: string) => ticker.endsWith("=F") || ticker.endsWith(".CME");

/**
 * How one Yahoo attempt ended, for the archive-repair receipt contract
 * (MogSort docs/research/archive-repair-yahoo-range-reach.md). `bars` and `no_data` are answers;
 * `out_of_range` is Yahoo's 422 refusal; `upstream_error` is a transport, 5xx or malformed failure.
 * A trailing attempt can also be `not_attempted`, with the reason it was not eligible.
 */
export type YahooAttemptOutcome = "bars" | "no_data" | "out_of_range" | "upstream_error";
export type YahooTrailingOutcome = YahooAttemptOutcome | "not_attempted";
export type YahooNotAttemptedReason = "start_too_old" | "future" | "not_futures" | "dated_returned_bars" | "dated_failed";

export interface YahooAttemptReceipt {
  outcome: YahooTrailingOutcome;
  reason?: YahooNotAttemptedReason;
  bars: number;
  /** Returned timestamp bounds after clipping to the requested window; null when no bars came back. */
  first_ts: string | null;
  last_ts: string | null;
}

export interface YahooCandlesReceipt {
  requested_from: string;
  requested_to: string;
  trailing_range: string;
  dated: YahooAttemptReceipt;
  trailing_range_attempt: YahooAttemptReceipt;
}

const attemptReceipt = (outcome: YahooTrailingOutcome, bars: Candle[], reason?: YahooNotAttemptedReason): YahooAttemptReceipt => ({
  outcome,
  ...(reason ? { reason } : {}),
  bars: bars.length,
  first_ts: bars.length ? new Date(bars[0].time).toISOString() : null,
  last_ts: bars.length ? new Date(bars[bars.length - 1].time).toISOString() : null,
});

export class YahooFinanceProvider implements MarketDataProvider {
  readonly name = "yahoo_finance";

  /** Invariant 3 (OD-15): never the bare symbol. `MES` charts on `MES=F` and `MNQ` on `MNQ=F`, with no mini fallback. */
  resolveProviderSymbol(canonicalSymbol: string) {
    const spec = FUTURES_SPECS[canonicalSymbol.toUpperCase()];
    if (!spec) throw new Error(`Unsupported symbol ${canonicalSymbol}`);
    return spec.yahooTicker;
  }

  supportsTickData() { return false; }

  async getCandles({ symbol, timeframe, from, to }: MarketDataQuery): Promise<Candle[]> {
    return this.getTickerCandles(this.resolveProviderSymbol(symbol), { timeframe, from, to });
  }

  async getTickerDailyCandles(ticker: string, { from, to }: { from: Date; to: Date }): Promise<Candle[]> {
    const params = new URLSearchParams({ interval: "1d", period1: String(Math.floor(from.getTime() / 1000)), period2: String(Math.floor(to.getTime() / 1000)), events: "history", includePrePost: "true" });
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${params}`;
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 MogMine/1.0", Accept: "application/json" }, next: { revalidate: 300 } });
    if (!response.ok) {
      const description = await response.text().catch(() => "");
      if (isYahooNoData(response.status, description)) return [];
      throw new Error(`Yahoo Finance returned ${response.status}`);
    }
    const payload = await response.json() as YahooChartResponse;
    const result = payload.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0];
    if (payload.chart?.error) {
      if (isYahooNoData(200, payload.chart.error.description)) return [];
      throw new Error(payload.chart.error.description || "Yahoo Finance error");
    }
    if (!result?.timestamp || !quote) return [];
    return result.timestamp.flatMap((timestamp, index): Candle[] => {
      const open = quote.open?.[index], high = quote.high?.[index], low = quote.low?.[index], close = quote.close?.[index];
      if (open == null || high == null || low == null || close == null) return [];
      const time = timestamp * 1000;
      return time < from.getTime() || time > to.getTime() ? [] : [{ time, open, high, low, close, volume: quote.volume?.[index] ?? 0 }];
    });
  }

  /**
   * Cleaned bars for an exact Yahoo ticker. The archive top-up uses it to read single contracts (`MESZ26.CME`).
   * Since 2026-12-30 Yahoo answers a short `period1`/`period2` futures request with no rows at all, while the same bars
   * come back for a trailing `range`. An empty answer is asked once more by range, then cut to the window. Only when the
   * whole window is inside that reach: a part of it would be cached and archived as if it were all of it.
   * A dated upstream failure still throws, exactly as before the receipt contract existed.
   */
  async getTickerCandles(ticker: string, query: Omit<MarketDataQuery, "symbol">): Promise<Candle[]> {
    const { candles, datedError } = await this.fetchWithFallback(ticker, query);
    if (datedError) throw datedError;
    return candles;
  }

  /**
   * The same fetch as `getTickerCandles`, plus the receipt: what the dated attempt did, what the
   * trailing-range attempt did (or why it was never attempted), the requested bounds and the returned
   * timestamp bounds. Never throws for an attempt failure — the failure is in the receipt — so a repair
   * job can record an upstream error instead of mistaking it for an empty window.
   */
  async getTickerCandlesWithReceipt(ticker: string, query: Omit<MarketDataQuery, "symbol">): Promise<{ candles: Candle[]; receipt: YahooCandlesReceipt }> {
    const { candles, receipt } = await this.fetchWithFallback(ticker, query);
    return { candles, receipt };
  }

  private async fetchWithFallback(ticker: string, { timeframe, from, to }: Omit<MarketDataQuery, "symbol">): Promise<{ candles: Candle[]; receipt: YahooCandlesReceipt; datedError?: Error }> {
    const window = { timeframe, from, to };
    const { range, days } = TRAILING_RANGE[timeframe];
    const receipt: YahooCandlesReceipt = {
      requested_from: from.toISOString(),
      requested_to: to.toISOString(),
      trailing_range: range,
      dated: attemptReceipt("no_data", []),
      trailing_range_attempt: attemptReceipt("not_attempted", []),
    };
    const dated = await this.requestAttempt(ticker, window, {
      period1: String(Math.floor(from.getTime() / 1000)),
      period2: String(Math.floor(to.getTime() / 1000)),
    });
    receipt.dated = attemptReceipt(dated.outcome, dated.bars);
    if (dated.outcome === "upstream_error") {
      receipt.trailing_range_attempt = attemptReceipt("not_attempted", [], "dated_failed");
      return { candles: [], receipt, datedError: dated.error ?? new Error("Yahoo Finance request failed") };
    }
    if (dated.bars.length) {
      receipt.trailing_range_attempt = attemptReceipt("not_attempted", [], "dated_returned_bars");
      return { candles: dated.bars, receipt };
    }
    if (!isFuturesTicker(ticker)) {
      receipt.trailing_range_attempt = attemptReceipt("not_attempted", [], "not_futures");
      return { candles: dated.bars, receipt };
    }
    const now = Date.now();
    if (from.getTime() > now) {
      receipt.trailing_range_attempt = attemptReceipt("not_attempted", [], "future");
      return { candles: dated.bars, receipt };
    }
    if (from.getTime() < now - days * 86_400_000) {
      receipt.trailing_range_attempt = attemptReceipt("not_attempted", [], "start_too_old");
      return { candles: dated.bars, receipt };
    }
    // The range URL never changes, so a long cache would hold back new bars.
    const trailing = await this.requestAttempt(ticker, window, { range }, 60);
    receipt.trailing_range_attempt = attemptReceipt(trailing.outcome, trailing.bars);
    // The dated request did answer: an empty window (a weekend) must not turn into an error,
    // and a failed retry is recorded in the receipt while the dated empty answer stands.
    return { candles: trailing.outcome === "bars" ? trailing.bars : dated.bars, receipt };
  }

  private async requestAttempt(ticker: string, { timeframe, from, to }: Omit<MarketDataQuery, "symbol">, span: Record<string, string>, revalidate = 300): Promise<{ bars: Candle[]; outcome: YahooAttemptOutcome; error?: Error }> {
    try {
      const params = new URLSearchParams({ interval: INTERVAL[timeframe], ...span, events: "history", includePrePost: "true" });
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${params}`;
      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 MogMine/1.0", Accept: "application/json" },
        next: { revalidate },
      });
      // 422: the range starts beyond what Yahoo serves for this interval. Not available, never retried (docs/10 §2).
      // 400 "Data doesn't exist for startDate …": a future or empty range. Also "nothing", not a failure.
      if (!response.ok) {
        const description = await response.text().catch(() => "");
        if (response.status === 422) return { bars: [], outcome: "out_of_range" };
        if (isYahooNoData(response.status, description)) return { bars: [], outcome: "no_data" };
        return { bars: [], outcome: "upstream_error", error: new Error(`Yahoo Finance returned ${response.status}`) };
      }

      const payload = await response.json() as YahooChartResponse;
      const result = payload.chart?.result?.[0];
      const quote = result?.indicators?.quote?.[0];
      if (payload.chart?.error) {
        if (isYahooNoData(200, payload.chart.error.description)) return { bars: [], outcome: "no_data" };
        return { bars: [], outcome: "upstream_error", error: new Error(payload.chart.error.description || "Yahoo Finance error") };
      }
      if (!result?.timestamp || !quote) return { bars: [], outcome: "no_data" };

      // Clean before use: drop null-price rows and the stray row outside the window (AGENTS §3b-8).
      const cleaned = result.timestamp.flatMap((timestamp, index): Candle[] => {
        const open = quote.open?.[index];
        const high = quote.high?.[index];
        const low = quote.low?.[index];
        const close = quote.close?.[index];
        if (open == null || high == null || low == null || close == null) return [];
        const time = timestamp * 1000;
        if (time < from.getTime() || time > to.getTime()) return [];
        return [{ time, open, high, low, close, volume: quote.volume?.[index] ?? 0 }];
      });
      const bars = dropLiveRow(cleaned, TIMEFRAME_MINUTES[timeframe] * 60_000);
      return { bars, outcome: bars.length ? "bars" : "no_data" };
    } catch (error) {
      return { bars: [], outcome: "upstream_error", error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  private async requestBars(ticker: string, window: Omit<MarketDataQuery, "symbol">, span: Record<string, string>, revalidate = 300): Promise<Candle[]> {
    const attempt = await this.requestAttempt(ticker, window, span, revalidate);
    if (attempt.outcome === "upstream_error") throw attempt.error ?? new Error("Yahoo Finance request failed");
    return attempt.bars;
  }
}

/**
 * During a session Yahoo appends the in-progress bar as a last row stamped "now" (e.g. 01:07:59),
 * off the bar grid. An open trade's range always ends at now, so it always gets one (R-03c).
 * Drop it when the row before it sits on the grid; the bar arrives properly on the next refresh.
 */
export function dropLiveRow(candles: Candle[], barMs: number): Candle[] {
  if (candles.length < 2) return candles;
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  return last.time % barMs !== 0 && previous.time % barMs === 0 ? candles.slice(0, -1) : candles;
}
