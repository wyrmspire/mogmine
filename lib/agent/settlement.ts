import { equityIndexSessionBounds } from "../session.ts";
import type { Candle } from "../trades.ts";
import type { SettlementQuote } from "../levels.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

/** Supplies the prior session's settlement quote, or null when it cannot be loaded. */
export type LevelsSettlementSource = (symbol: SettlementQuote["symbol"], priorSessionDate: string) => Promise<SettlementQuote | null>;

export const SETTLEMENT_SOURCE_LABELS = {
  stated: "Trader stated settlement",
  cme: "CME settlement",
  yahoo: "Yahoo 1d close",
} as const;

const ET_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const calendarDate = (ms: number) => ET_DATE.format(ms);

export function settlementQuoteFromDailyBars(bars: readonly Candle[], symbol: SettlementQuote["symbol"], priorSessionDate: string): SettlementQuote | null {
  const label = calendarDate(equityIndexSessionBounds(priorSessionDate).open);
  const bar = bars.find((item) => calendarDate(item.time) === label);
  return bar ? { symbol, sessionDate: priorSessionDate, availableAt: equityIndexSessionBounds(priorSessionDate).close, price: bar.close, source: SETTLEMENT_SOURCE_LABELS.yahoo, isProxy: true } : null;
}

export function chainSettlementSources(...sources: LevelsSettlementSource[]): LevelsSettlementSource {
  return async (symbol, priorSessionDate) => {
    for (const source of sources) {
      try {
        const quote = await source(symbol, priorSessionDate);
        if (quote) return quote;
      } catch { /* One unavailable source must not hide later fallbacks. */ }
    }
    return null;
  };
}

export interface SettlementProvenance {
  source: string;
  is_proxy: boolean;
  price: number;
  session_date: string;
  alternatives: Array<{ source: string; price: number; delta_points: number }>;
}

export function settlementProvenance(quote: SettlementQuote | null): SettlementProvenance | null {
  if (!quote) return null;
  return {
    source: quote.source,
    is_proxy: quote.isProxy,
    price: quote.price,
    session_date: quote.sessionDate,
    alternatives: (quote.alternatives ?? []).map((alternative) => ({
      ...alternative,
      delta_points: alternative.price - quote.price,
    })),
  };
}

export function yahooSettlementSource(provider: YahooFinanceProvider): LevelsSettlementSource {
  return async (symbol, priorSessionDate) => {
    const labelMs = equityIndexSessionBounds(priorSessionDate).open;
    const bars = await provider.getTickerDailyCandles(provider.resolveProviderSymbol(symbol), { from: new Date(labelMs - 10 * 86_400_000), to: new Date(labelMs + 4 * 86_400_000) });
    return settlementQuoteFromDailyBars(bars, symbol, priorSessionDate);
  };
}

let source: LevelsSettlementSource | undefined;
export function defaultSettlementSource(): LevelsSettlementSource {
  if (!source) source = yahooSettlementSource(new YahooFinanceProvider());
  return source;
}
