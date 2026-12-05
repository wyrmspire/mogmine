import { equityIndexSessionBounds } from "../session.ts";
import type { Candle } from "../trades.ts";
import type { SettlementQuote } from "../levels.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

/** Supplies the prior session's settlement quote (docs/12 D-009), or null when it cannot be loaded. */
export type LevelsSettlementSource = (symbol: SettlementQuote["symbol"], priorSessionDate: string) => Promise<SettlementQuote | null>;

const ET_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const calendarDate = (ms: number) => ET_DATE.format(ms);

export function settlementQuoteFromDailyBars(bars: readonly Candle[], symbol: SettlementQuote["symbol"], priorSessionDate: string): SettlementQuote | null {
  const label = calendarDate(equityIndexSessionBounds(priorSessionDate).open);
  const bar = bars.find((item) => calendarDate(item.time) === label);
  return bar ? { symbol, sessionDate: priorSessionDate, availableAt: equityIndexSessionBounds(priorSessionDate).close, price: bar.close, source: "Yahoo 1d close", isProxy: false } : null;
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
