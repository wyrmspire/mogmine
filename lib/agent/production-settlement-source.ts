// Server composition root. Routes may import this store-backed module; lib/agent/handle.ts may not.
import { equityIndexSessionBounds } from "../session.ts";
import { createSettlementStore } from "../market-data/settlement-store.ts";
import { defaultSettlementSource, SETTLEMENT_SOURCE_LABELS } from "./settlement.ts";
import type { LevelsSettlementSource } from "./settlement.ts";

const tickerOf = (symbol: "MES" | "MNQ"): "MES=F" | "MNQ=F" => `${symbol}=F`;
let singleton: LevelsSettlementSource | undefined;

export function productionSettlementSource(injectedStore?: ReturnType<typeof createSettlementStore>, fallback: LevelsSettlementSource = defaultSettlementSource()): LevelsSettlementSource {
  if (injectedStore) return buildSource(injectedStore, fallback);
  if (!singleton) singleton = buildSource(createSettlementStore(), fallback);
  return singleton;
}

function buildSource(store: ReturnType<typeof createSettlementStore>, fallback: LevelsSettlementSource): LevelsSettlementSource {
  return async (symbol, priorSessionDate) => {
    const rows = store ? await store.getSettlements(tickerOf(symbol), priorSessionDate).catch(() => []) : [];
    const stated = rows.find((row) => row.source === "trader_stated");
    const cme = rows.find((row) => row.source === "cme");
    const availableAt = equityIndexSessionBounds(priorSessionDate).close;
    if (stated) return { symbol, sessionDate: priorSessionDate, availableAt, price: stated.settle, source: SETTLEMENT_SOURCE_LABELS.stated, isProxy: false, ...(cme ? { alternatives: [{ source: SETTLEMENT_SOURCE_LABELS.cme, price: cme.settle }] } : {}) };
    const yahoo = rows.find((row) => row.source === "yahoo_1d");
    if (cme) return { symbol, sessionDate: priorSessionDate, availableAt, price: cme.settle, source: SETTLEMENT_SOURCE_LABELS.cme, isProxy: false, ...(yahoo ? { alternatives: [{ source: SETTLEMENT_SOURCE_LABELS.yahoo, price: yahoo.settle }] } : {}) };
    return fallback(symbol, priorSessionDate);
  };
}
