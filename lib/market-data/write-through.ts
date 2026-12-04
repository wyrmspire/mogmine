// Server only. Write-through top-up for the agent candle loader (Wave 20): when a load fetches Yahoo bars to
// fill archive gaps, those bars are persisted into the archive through the same top-up store the nightly
// cron uses, so use itself keeps the archive topped up. The store's upsert is guarded by the database
// source-precedence trigger (`mogmine_preserve_databento_candle`: databento > tradingview > yahoo_finance),
// so a Yahoo write-through can never replace a Databento or TradingView row.
import type { Candle } from "../trades.ts";
import type { ArchiveRow } from "./top-up.ts";
import { createTopUpStore } from "./top-up-store.ts";

/** Persists freshly fetched bars into the archive. Implementations may throw; callers must not rely on it. */
export type ArchiveCandleWriter = (rows: ArchiveRow[]) => Promise<void>;

/** The default writer: the Supabase top-up store. `null` when the archive is unconfigured on this server. */
export function defaultArchiveCandleWriter(): ArchiveCandleWriter | null {
  const store = createTopUpStore();
  return store ? (rows) => store.upsertCandles(rows) : null;
}

/** Archive rows for cleaned fetched bars, under the provider ticker (`MES=F`), always source `yahoo_finance`. */
export function yahooArchiveRows(ticker: string, bars: readonly Candle[]): ArchiveRow[] {
  return bars.map((bar) => ({
    symbol: ticker,
    timeframe: "1m",
    ts: new Date(bar.time).toISOString(),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
    source: "yahoo_finance",
  }));
}

/**
 * Best-effort persist of freshly fetched Yahoo bars. Never throws and never touches the response path:
 * a store failure is logged and swallowed so the read that fetched the bars answers exactly as it would
 * have before write-through existed.
 */
export async function persistFetchedBars(writer: ArchiveCandleWriter, ticker: string, bars: readonly Candle[]): Promise<void> {
  if (bars.length === 0) return;
  try {
    await writer(yahooArchiveRows(ticker, bars));
  } catch (error) {
    console.error("candle write-through failed:", error instanceof Error ? error.message : String(error));
  }
}
