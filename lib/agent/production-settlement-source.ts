// Server composition root. Routes may import this store-backed module; lib/agent/handle.ts may not.
import { equityIndexSessionBounds } from "../session.ts";
import { createSettlementStore } from "../market-data/settlement-store.ts";
import type { StoredSettlement } from "../market-data/settlement-store.ts";
import { defaultSettlementSource, SETTLEMENT_SOURCE_LABELS } from "./settlement.ts";
import type { LevelsSettlementSource } from "./settlement.ts";
import type { SettlementQuote } from "../levels.ts";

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
    const availableAt = equityIndexSessionBounds(priorSessionDate).close;
    const fromRow = (row: StoredSettlement, source: string, isProxy: boolean): SettlementQuote => ({ symbol, sessionDate: priorSessionDate, availableAt, price: row.settle, source, isProxy });
    // Every consulted source contributes a candidate, in precedence order (stated > CME > Yahoo).
    // The winner is the first candidate; the rest ride as alternatives so a disagreement between
    // sources stays visible in the payload instead of being silently dropped (Wave 25-C).
    const candidates: SettlementQuote[] = [];
    const stated = rows.find((row) => row.source === "trader_stated");
    if (stated) candidates.push(fromRow(stated, SETTLEMENT_SOURCE_LABELS.stated, false));
    const cme = rows.find((row) => row.source === "cme");
    if (cme) candidates.push(fromRow(cme, SETTLEMENT_SOURCE_LABELS.cme, false));
    // Yahoo is one logical source consulted in two forms: a stored yahoo_1d row when one exists
    // (the archived quote for the session), otherwise the live fallback provider. The fallback is
    // consulted even when a stated or CME row wins, so the Yahoo value can ride as an alternative;
    // a fallback that throws or returns null contributes nothing.
    const storedYahoo = rows.find((row) => row.source === "yahoo_1d");
    const yahoo = storedYahoo
      ? fromRow(storedYahoo, SETTLEMENT_SOURCE_LABELS.yahoo, true)
      : await fallback(symbol, priorSessionDate).catch(() => null);
    if (yahoo) candidates.push(yahoo);
    const [winner, ...rest] = candidates;
    if (!winner) return null;
    return rest.length ? { ...winner, alternatives: rest.map((quote) => ({ source: quote.source, price: quote.price })) } : winner;
  };
}
