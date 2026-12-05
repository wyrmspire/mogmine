// The settlement quote for the trade chart, on the device. The agent resolves the same quote
// server-side (lib/agent/settlement.ts); both surfaces produce the same SettlementQuote through
// the shared LV-02 picker in lib/levels.ts, so the chart and the agent read the same daily bar
// the same way. A completed session's settlement never changes, so a loaded quote is cached in
// IndexedDB and old trades keep their PDC and pivots offline. A failed load resolves to null:
// the levels are then withheld by name (lib/chart-levels.ts), never guessed.
import { idbGet, idbSet } from "./idb.ts";
import { settlementQuoteFromDailyBars } from "./levels.ts";
import type { SettlementQuote } from "./levels.ts";
import { equityIndexSessionBounds } from "./session.ts";
import type { Candle } from "./trades.ts";

export interface SettlementDependencies {
  read(key: string): Promise<SettlementQuote | undefined>;
  write(key: string, value: SettlementQuote): Promise<unknown>;
  request(symbol: string, fromMs: number, toMs: number): Promise<{ candles?: Candle[] }>;
}

const DAY_MS = 86_400_000;

/** Cache key for one symbol's settlement on one session date. */
export function settlementKey(symbol: string, priorSessionDate: string) {
  return `settlement:${symbol.toUpperCase()}:${priorSessionDate}`;
}

/** The prior session's settlement quote: the cache when present, else the daily bars, else null. */
export async function loadSettlementQuote(
  symbol: string,
  priorSessionDate: string,
  dependencies?: SettlementDependencies,
): Promise<SettlementQuote | null> {
  const upper = symbol.toUpperCase();
  if (upper !== "MES" && upper !== "MNQ") return null;
  const deps: SettlementDependencies = dependencies ?? {
    read: (key) => idbGet<SettlementQuote>(key),
    write: (key, value) => idbSet(key, value),
    request: async (requestSymbol, from, to) => {
      const params = new URLSearchParams({ symbol: requestSymbol, from: new Date(from).toISOString(), to: new Date(to).toISOString(), timeframe: "1d" });
      const response = await fetch(`/api/market-data?${params}`);
      if (!response.ok) throw new Error(response.status === 404 ? "no-bars" : "unavailable");
      return response.json();
    },
  };
  const key = settlementKey(upper, priorSessionDate);
  const cached = await deps.read(key).catch(() => undefined);
  // This loader's only data source is Yahoo daily bars, so every quote it returns — cached or
  // fresh — is the Yahoo proxy. The shared picker returns the raw quote; the source owns the
  // provenance (Wave 24-B demotion), exactly as the server's Yahoo source relabels its quotes.
  // Normalizing on read also repairs quotes cached before the relabel existed.
  if (cached) return { ...cached, isProxy: true };
  // The same search window the agent source asks (LV-02): 10 days before the label, 4 after.
  const labelMs = equityIndexSessionBounds(priorSessionDate).open;
  try {
    const body = await deps.request(upper, labelMs - 10 * DAY_MS, labelMs + 4 * DAY_MS);
    if (!Array.isArray(body.candles) || !body.candles.length) return null;
    const picked = settlementQuoteFromDailyBars(body.candles, upper, priorSessionDate);
    const quote = picked ? { ...picked, isProxy: true } : null;
    if (quote) await deps.write(key, quote).catch(() => undefined);
    return quote;
  } catch {
    return null;
  }
}
