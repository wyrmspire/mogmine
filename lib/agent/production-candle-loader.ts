// Server only. Production composition root for the shared agent candle loader (Wave 20). The route layer
// (app/api/v1/*) passes this loader into the candle-loading handlers, so a production load wires the
// archive write-through: freshly fetched Yahoo bars are persisted through the top-up store. This module
// is the one place that joins lib/agent/candles.ts to lib/market-data/top-up-store.ts, and it is imported
// only by route files — never by anything lib/agent/handle.ts reaches, so the #185a server graph stays
// free of store modules (the same pattern as lib/agent/market-topup.ts).
import { createCandleLoader } from "./candles.ts";
import type { CandleLoader } from "./candles.ts";
import { readArchiveCandles } from "../market-data/archive.ts";
import { createTopUpStore } from "../market-data/top-up-store.ts";
import type { ArchiveCandleWriter } from "../market-data/write-through.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

/** The default writer: the Supabase top-up store. `null` when the archive is unconfigured on this server. */
export function defaultArchiveCandleWriter(): ArchiveCandleWriter | null {
  const store = createTopUpStore();
  return store ? (rows) => store.upsertCandles(rows) : null;
}

let productionLoader: CandleLoader | undefined;

/**
 * The shared production loader: Supabase archive first, Yahoo through the provider adapter, and the
 * write-through writer attached. A lazy singleton, like `defaultCandleLoader`, so every route shares
 * one cache and one upstream limiter.
 */
export function productionCandleLoader(): CandleLoader {
  if (!productionLoader) {
    productionLoader = createCandleLoader({
      provider: new YahooFinanceProvider(),
      archive: readArchiveCandles,
      archiveWriter: defaultArchiveCandleWriter(),
    });
  }
  return productionLoader;
}
