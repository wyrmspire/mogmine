// The settlement quote for the trade chart, on the device. The device defers to the server
// chain (GET /api/settlement): trader stated, then CME, then the Yahoo 1d close as a labelled
// proxy — the same resolution the agent and GET /api/v1/levels use (lib/agent/settlement.ts,
// composed in lib/agent/production-settlement-source.ts), so the chart's PDC and floor pivots
// match theirs. An authoritative quote (stated or CME) never changes once its session has
// completed, so it is cached in IndexedDB and served without asking again. A Yahoo proxy can
// be superseded when a stated settlement is recorded later, so a cached proxy is only a
// fallback for when the chain cannot be reached — and when the device must pick the daily bar
// itself (the shared LV-02 picker in lib/levels.ts), the quote is labelled the proxy it is,
// the way the server source labels its own. Every Yahoo-derived quote this loader returns
// carries that label — one an older cache wrote without it is repaired on read, never
// served missing. A failed load resolves to null: the levels are then withheld by name
// (lib/chart-levels.ts), never guessed.
import { idbGet, idbSet } from "./idb.ts";
import { settlementQuoteFromDailyBars } from "./levels.ts";
import type { SettlementQuote } from "./levels.ts";
import { equityIndexSessionBounds } from "./session.ts";
import type { Candle } from "./trades.ts";

export interface SettlementDependencies {
  read(key: string): Promise<SettlementQuote | undefined>;
  write(key: string, value: SettlementQuote): Promise<unknown>;
  request(symbol: string, fromMs: number, toMs: number): Promise<{ candles?: Candle[] }>;
  /** The server chain's quote for the session, or null when the chain has none. Rejects when the chain cannot be reached. */
  requestQuote(symbol: string, priorSessionDate: string): Promise<SettlementQuote | null>;
}

const DAY_MS = 86_400_000;

// The source label the LV-02 picker stamps on a daily-bar quote (lib/levels.ts). A cached quote
// carrying it is a Yahoo close whatever an older cache wrote in its isProxy field, so it counts
// as a proxy here just as the server chain counts it.
const YAHOO_DAILY_SOURCE = "Yahoo 1d close";

function isProxyQuote(quote: SettlementQuote): boolean {
  return quote.isProxy || quote.source === YAHOO_DAILY_SOURCE;
}

// The proxy label, applied: a quote already carrying it passes through untouched; one
// missing it — a cache written before the relabel, a chain answer stamped without it — is
// repaired into a labelled copy rather than served as authoritative.
function asProxy(quote: SettlementQuote): SettlementQuote {
  return quote.isProxy ? quote : { ...quote, isProxy: true };
}

/** Cache key for one symbol's settlement on one session date. */
export function settlementKey(symbol: string, priorSessionDate: string) {
  return `settlement:${symbol.toUpperCase()}:${priorSessionDate}`;
}

/** The prior session's settlement quote: the chain's answer, else the cache, else the local pick, else null. */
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
    requestQuote: async (requestSymbol, sessionDate) => {
      const params = new URLSearchParams({ symbol: requestSymbol, session_date: sessionDate });
      const response = await fetch(`/api/settlement?${params}`);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("unavailable");
      const body = await response.json() as { quote?: SettlementQuote };
      return body.quote ?? null;
    },
  };
  const key = settlementKey(upper, priorSessionDate);
  const cached = await deps.read(key).catch(() => undefined);
  // An authoritative quote never changes: serve it without asking the network again.
  if (cached && !isProxyQuote(cached)) return cached;
  try {
    const chained = await deps.requestQuote(upper, priorSessionDate);
    if (chained) {
      // The chain's Yahoo leg is a proxy like any other Yahoo-derived quote: if its answer
      // carries the Yahoo source without the proxy stamp, the stamp is repaired before the
      // quote is cached or served — never passed on missing (Lane D's discipline).
      const quote = isProxyQuote(chained) ? asProxy(chained) : chained;
      await deps.write(key, quote).catch(() => undefined);
      return quote;
    }
  } catch { /* The chain cannot be reached: the cache and the local pick remain. */ }
  // The fallback cache is a proxy by construction (an authoritative quote returned above):
  // serve it with its label repaired, so a quote cached before the relabel existed is never
  // served as authoritative.
  if (cached) return asProxy(cached);
  // The same search window the agent source asks (LV-02): 10 days before the label, 4 after.
  const labelMs = equityIndexSessionBounds(priorSessionDate).open;
  try {
    const body = await deps.request(upper, labelMs - 10 * DAY_MS, labelMs + 4 * DAY_MS);
    if (!Array.isArray(body.candles) || !body.candles.length) return null;
    const picked = settlementQuoteFromDailyBars(body.candles, upper, priorSessionDate);
    if (!picked) return null;
    // The local pick reads Yahoo's daily bar directly: it is the chain's proxy, labelled so.
    const quote: SettlementQuote = { ...picked, isProxy: true };
    await deps.write(key, quote).catch(() => undefined);
    return quote;
  } catch {
    return null;
  }
}
