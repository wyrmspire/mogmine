import { equityIndexSessionBounds } from "../session.ts";
import { settlementQuoteFromDailyBars } from "../levels.ts";
import type { SettlementQuote } from "../levels.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

/** Supplies the prior session's settlement quote (docs/12 D-009), or null when it cannot be loaded. */
export type LevelsSettlementSource = (symbol: SettlementQuote["symbol"], priorSessionDate: string) => Promise<SettlementQuote | null>;

// The LV-02 picker itself lives in lib/levels.ts, shared with the client loader (lib/settlement.ts).
export { settlementQuoteFromDailyBars };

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
