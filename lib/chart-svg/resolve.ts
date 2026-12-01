// Server-side lookups the chart handler needs: the stored trade, the Practice pass, canonical levels at the chart's time,
// and warm-up bars. Each is injectable so tests never touch Supabase or the network.
import { levelRole } from "../chart-levels.ts";
import type { LevelRole } from "../chart-levels.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { sessionDate } from "../session.ts";
import type { Candle, TradeRecord } from "../trades.ts";
import type { ComputedLevelType } from "../levels.ts";
import { buildAgentLevels } from "../agent/levels.ts";
import type { AgentLevelsPayload, LevelsCandleSource } from "../agent/levels.ts";
import { RANGE_CAP_MS, loadAgentCandles } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import type { SupabaseLike } from "../persistence/supabase-adapter.ts";
import type { ChartDocument, ChartLevelInput } from "./document.ts";
import { selectWarmup } from "./indicators.ts";
import type { WarmupNeed } from "./indicators.ts";

export interface PracticePass { cursor_time: string }
export interface Lookup { userId: string; db: SupabaseLike }

export interface ChartLookups {
  loadTrade?: (id: string, who: Lookup) => Promise<TradeRecord | null>;
  loadPractice?: (id: string, who: Lookup) => Promise<PracticePass | null>;
  /** Canonical levels at `asOfIso` for the chart's session. Null when they cannot be computed. */
  resolveLevels?: (query: { symbol: string; sessionDate: string; asOfIso: string }, who: Lookup & { loader: CandleLoader; tokenId: string }) => Promise<AgentLevelsPayload | null>;
}

function commandsFor(who: Lookup): JournalCommands {
  return createJournalCommands(createSupabaseAdapter({ client: who.db, candles: createMemoryCandleStore() }).repositories, who.userId);
}

export async function defaultLoadTrade(id: string, who: Lookup): Promise<TradeRecord | null> {
  const read = await commandsFor(who).read("trades", id);
  return read.ok ? (read.value as unknown as TradeRecord) : null;
}

export async function defaultLoadPractice(id: string, who: Lookup): Promise<PracticePass | null> {
  const read = await commandsFor(who).read("practice_sessions", id);
  return read.ok ? { cursor_time: (read.value as unknown as { cursor_time: string }).cursor_time } : null;
}

export async function defaultResolveLevels(query: { symbol: string; sessionDate: string; asOfIso: string }, who: Lookup & { loader: CandleLoader; tokenId: string }): Promise<AgentLevelsPayload | null> {
  const source: LevelsCandleSource = async (symbol, from, to, tf) => {
    const loaded = await loadAgentCandles(who.loader, { symbol, timeframe: tf, from, to }, who.tokenId);
    if (!loaded.ok) throw new Error(loaded.message);
    return { bars: loaded.value.bars, provider: loaded.value.provider };
  };
  try {
    const built = await buildAgentLevels(query, commandsFor(who), source);
    return built.ok ? built.value : null;
  } catch { return null; }
}

export type LevelResolution = { ok: true; levels: ChartLevelInput[] } | { ok: false; error: string };

/** Turns canonical keys into drawable levels at the chart's time. Unknown or withheld keys say why. */
export function levelsFromPayload(keys: readonly string[], payload: AgentLevelsPayload, referencePrice: number): LevelResolution {
  const levels: ChartLevelInput[] = [];
  for (const key of keys) {
    const hit = payload.computed.find((c) => c.key === key);
    if (hit) {
      const role: LevelRole = levelRole({ type: key as ComputedLevelType, price: hit.value }, referencePrice);
      levels.push({ price: hit.value, label: hit.label, role });
      continue;
    }
    const withheld = payload.withheld.find((w) => w.key === key);
    if (withheld) return { ok: false, error: `Level "${key}" is withheld at this time (${withheld.reason}).` };
    return { ok: false, error: `Unknown level key "${key}". Available at this time: ${payload.computed.map((c) => c.key).join(", ") || "none"}.` };
  }
  return { ok: true, levels };
}

/** Agent-supplied price levels are marked as such so a reader never mistakes them for computed ones. */
export const AGENT_SUFFIX = " (agent)";
export const labelAgentLevels = (levels: readonly ChartLevelInput[]): ChartLevelInput[] => levels.map((l) => ({ ...l, label: `${l.label}${AGENT_SUFFIX}` }));

/** Session date the canonical levels are read for: the session of the last instant the chart may know. */
export const levelSessionDate = (asOfMs: number): string => sessionDate(asOfMs - 1);

/**
 * Loads bars before the window for indicator seeding: up to four loader-sized windows going back, stopping when the need is
 * met. Failure is not fatal; the chart then says the warm-up was incomplete.
 */
export async function loadWarmup(loader: CandleLoader, doc: ChartDocument, from: number, need: WarmupNeed, tokenId: string): Promise<{ bars: Candle[]; complete: boolean }> {
  if (!need.vwap && need.emaBars === 0) return { bars: [], complete: true };
  const cap = RANGE_CAP_MS[doc.timeframe];
  let prior: Candle[] = [];
  let end = from;
  for (let i = 0; i < 4; i += 1) {
    const loaded = await loadAgentCandles(loader, { symbol: doc.symbol, timeframe: doc.timeframe, from: end - cap, to: end }, tokenId);
    if (!loaded.ok) break;
    prior = [...loaded.value.bars, ...prior];
    end -= cap;
    if (need.emaBars === 0 && prior.length > 0) break;
    if (need.emaBars > 0 && prior.length >= need.emaBars + 1) break;
  }
  return selectWarmup(prior, from, need);
}
