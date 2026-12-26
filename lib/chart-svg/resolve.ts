// Server-side lookups the chart handler needs: the stored trade, the Practice pass, canonical levels at the chart's time,
// and warm-up bars. Each is injectable so tests never touch Supabase or the network.
import { levelRole } from "../chart-levels.ts";
import type { LevelRole } from "../chart-levels.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { isPracticeAccount } from "../accounts.ts";
import { equityIndexSessionBounds, sessionDate, sessionWeekMonday } from "../session.ts";
import type { Candle, TradeRecord } from "../trades.ts";
import { canonicalLevelKey } from "../levels.ts";
import { buildAgentLevels } from "../agent/levels.ts";
import { defaultSettlementSource } from "../agent/settlement.ts";
import type { LevelsSettlementSource } from "../agent/settlement.ts";
import type { AgentLevelsPayload, LevelsCandleSource } from "../agent/levels.ts";
import { RANGE_CAP_MS, loadAgentCandles } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import type { SupabaseLike } from "../persistence/supabase-adapter.ts";
import type { ChartDocument, ChartExtent, ChartLevelInput, ChartLevelKeyInput } from "./document.ts";
import type { ClusterLevelInput } from "./cluster.ts";
import { seedAnchor, selectWarmup } from "./indicators.ts";
import type { WarmupNeed } from "./indicators.ts";

export interface PracticePass { cursor_time: string; account_id?: string | null }
export type AccountEnv = "trading" | "practice";
export interface Lookup { userId: string; db: SupabaseLike }

export interface ChartLookups {
  loadTrade?: (id: string, who: Lookup) => Promise<TradeRecord | null>;
  loadPractice?: (id: string, who: Lookup) => Promise<PracticePass | null>;
  /** The environment of the trade's account, to tell an unlinked Practice trade from a Trading one. Null when unknown. */
  loadAccountEnv?: (id: string, who: Lookup) => Promise<AccountEnv | null>;
  /** Canonical levels at `asOfIso` for the chart's session. Null when they cannot be computed. */
  resolveLevels?: (query: { symbol: string; sessionDate: string; asOfIso: string }, who: Lookup & { loader: CandleLoader; tokenId: string; settlementSource?: LevelsSettlementSource }) => Promise<AgentLevelsPayload | null>;
  settlementSource?: LevelsSettlementSource;
}

function commandsFor(who: Lookup): JournalCommands {
  return createJournalCommands(createSupabaseAdapter({ client: who.db, candles: createMemoryCandleStore() }).repositories, who.userId);
}

export async function defaultLoadTrade(id: string, who: Lookup): Promise<TradeRecord | null> {
  const read = await commandsFor(who).read("trades", id);
  return read.ok ? (read.value.record as unknown as TradeRecord) : null;
}

export async function defaultLoadPractice(id: string, who: Lookup): Promise<PracticePass | null> {
  const read = await commandsFor(who).read("practice_sessions", id);
  if (!read.ok) return null;
  const record = read.value.record as unknown as { cursor_time: string; account_id?: string | null };
  return { cursor_time: record.cursor_time, account_id: record.account_id ?? null };
}

export async function defaultLoadAccountEnv(id: string, who: Lookup): Promise<AccountEnv | null> {
  try {
    const read = await commandsFor(who).read("accounts", id);
    return read.ok ? (isPracticeAccount(read.value.record as { mode?: string; environment?: string }) ? "practice" : "trading") : null;
  } catch { return null; }
}

export async function defaultResolveLevels(query: { symbol: string; sessionDate: string; asOfIso: string }, who: Lookup & { loader: CandleLoader; tokenId: string; settlementSource?: LevelsSettlementSource }): Promise<AgentLevelsPayload | null> {
  const source: LevelsCandleSource = async (symbol, from, to, tf) => {
    const loaded = await loadAgentCandles(who.loader, { symbol, timeframe: tf, from, to }, who.tokenId);
    if (!loaded.ok) throw new Error(loaded.message);
    return { bars: loaded.value.bars, provider: loaded.value.provider };
  };
  try {
    const built = await buildAgentLevels(query, commandsFor(who), source, undefined, who.settlementSource ?? defaultSettlementSource());
    return built.ok ? built.value : null;
  } catch { return null; }
}

export type LevelResolution = { ok: true; levels: ChartLevelInput[] } | { ok: false; error: string };
export type KeyedLevelResolution = { ok: true; levels: ClusterLevelInput[] } | { ok: false; error: string };

/** Turns canonical keys into keyed levels at the chart's time. Unknown or withheld keys say why.
 * Entries are plain key strings (older callers) or { key } objects carrying an optional time extent. */
export function keyedLevelsFromPayload(keys: readonly (string | ChartLevelKeyInput)[], payload: AgentLevelsPayload, referencePrice: number): KeyedLevelResolution {
  const levels: ClusterLevelInput[] = [];
  for (const entry of keys) {
    const requested = typeof entry === "string" ? entry : entry.key;
    // Legacy keys (`pdh`, `rth_high`) resolve to their scope-explicit canonical key, same price.
    const key = canonicalLevelKey(requested) ?? requested;
    const hit = payload.computed.find((c) => c.key === key);
    if (hit) {
      const role: LevelRole = levelRole({ type: hit.key, price: hit.value }, referencePrice);
      // Server-stamped known_at wins over any caller claim (docs/42 gap 2): an agent cannot
      // move a level's origin earlier (or later) than the engine says it became knowable.
      const extent: ChartExtent = typeof entry === "string" ? {} : entry;
      const knownAt = hit.known_at ?? extent.known_at;
      if (knownAt && extent.from && Date.parse(extent.from) < Date.parse(knownAt)) {
        return { ok: false, error: `Level "${key}" cannot draw from ${extent.from}: it only became knowable at ${knownAt}.` };
      }
      if (knownAt && extent.to && Date.parse(extent.to) <= Date.parse(knownAt)) {
        return { ok: false, error: `Level "${key}" cannot end at ${extent.to}: it only became knowable at ${knownAt}.` };
      }
      levels.push({
        key, price: hit.value, label: hit.label, role,
        ...(extent.from || knownAt ? { from: extent.from ?? knownAt } : {}),
        ...(extent.to ? { to: extent.to } : {}),
        ...(knownAt ? { known_at: knownAt } : {}),
      });
      continue;
    }
    const withheld = payload.withheld.find((w) => w.key === key);
    if (withheld) return { ok: false, error: `Level "${key}" (${withheld.label}) is withheld at this time: ${withheld.reason} in the ${withheld.window} window${withheld.missing_bars ? ` (${withheld.missing_bars} bars missing)` : ""}.` };
    return { ok: false, error: `Unknown level key "${key}". Available at this time: ${payload.computed.map((c) => c.key).join(", ") || "none"}.` };
  }
  return { ok: true, levels };
}

/** Turns canonical keys into drawable levels at the chart's time. Unknown or withheld keys say why.
 * A key entry's time extent (Wave 25 F1) rides onto the resolved level, so a canonical level is
 * time-boxed exactly where its explicit { price, label, role } counterpart would be. Plain string
 * keys (older callers) resolve unbounded. */
export function levelsFromPayload(keys: readonly (string | ChartLevelKeyInput)[], payload: AgentLevelsPayload, referencePrice: number): LevelResolution {
  const resolved = keyedLevelsFromPayload(keys, payload, referencePrice);
  if (!resolved.ok) return resolved;
  // keyedLevelsFromPayload resolves exactly one level per key entry, in entry order, extent attached.
  return {
    ok: true,
    levels: resolved.levels.map(({ price, label, role, from, to, known_at }) => ({
      price, label, role,
      ...(from ? { from } : {}), ...(to ? { to } : {}), ...(known_at ? { known_at } : {}),
    })),
  };
}

/** Agent-supplied price levels are marked as such so a reader never mistakes them for computed ones. */
export const AGENT_SUFFIX = " (agent)";
export const labelAgentLevels = (levels: readonly ChartLevelInput[]): ChartLevelInput[] => levels.map((l) => ({ ...l, label: `${l.label}${AGENT_SUFFIX}`, truth: l.truth ?? "annotation" }));
/** Canonical levels resolved after the trade's entry are hindsight and say so. */
export const HINDSIGHT_SUFFIX = " (hindsight)";

/** Canonical levels are stamped "verified" (server-computed, docs/35 §5); chart-end resolution adds the hindsight label. */
export const markCanonicalLevels = (levels: readonly ChartLevelInput[], hindsight: boolean): ChartLevelInput[] =>
  levels.map((l) => ({ ...l, truth: "verified", ...(hindsight ? { label: `${l.label}${HINDSIGHT_SUFFIX}` } : {}) }));

/** Session date the canonical levels are read for: the session of the last instant the chart may know. */
export const levelSessionDate = (asOfMs: number): string => sessionDate(asOfMs - 1);

/**
 * Loads bars before the window for indicator seeding: up to four loader-sized windows going back, stopping when the need is
 * met. Failure is not fatal; the chart then says the warm-up was incomplete.
 */
export async function loadWarmup(loader: CandleLoader, doc: ChartDocument, from: number, need: WarmupNeed, tokenId: string): Promise<{ bars: Candle[]; complete: boolean; seedAnchor: number | null }> {
  if (!need.vwap && !need.weeklyVwap && !need.overnightVwap && !need.valueArea && !need.openingRange && need.emaBars === 0) return { bars: [], complete: true, seedAnchor: null };
  const anchor = need.emaBars > 0 ? seedAnchor(from, doc.timeframe, Math.max(0, ...(doc.layers.ema ?? []))) : undefined;
  const weekOpen = need.weeklyVwap ? equityIndexSessionBounds(sessionWeekMonday(sessionDate(from))).open : undefined;
  const cap = RANGE_CAP_MS[doc.timeframe];
  let prior: Candle[] = [];
  let end = from;
  for (let i = 0; i < (need.weeklyVwap ? 6 : 4); i += 1) {
    const loaded = await loadAgentCandles(loader, { symbol: doc.symbol, timeframe: doc.timeframe, from: end - cap, to: end }, tokenId);
    if (!loaded.ok) break;
    prior = [...loaded.value.bars, ...prior];
    end -= cap;
    if (need.emaBars === 0 && prior.length > 0 && (weekOpen === undefined || prior[0].time <= weekOpen)) break;
    // Keep loading until the earliest anchor any series needs is covered: the EMA seed anchor
    // alone is not enough when weekly VWAP also needs the week open (earlier on a Friday).
    // The returned seedAnchor stays the EMA anchor; only the loading goes further back.
    const earliest = Math.min(anchor ?? Infinity, weekOpen ?? Infinity);
    if (need.emaBars > 0 && prior.length >= need.emaBars + 1 && (earliest === Infinity || prior[0].time <= earliest)) break;
  }
  return { ...selectWarmup(prior, from, need, anchor), seedAnchor: anchor ?? null };
}
