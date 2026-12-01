// Helper utilities for agent dispatch routing and HTTP errors.
import type { CollectionKey, PersistError } from "../persistence/contract.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { AgentRoute, AgentDispatch } from "./dispatch.ts";
import { decodeRouteParam, isCollectionKey, isSingletonKey, COLLECTION_KEYS, SINGLETON_KEYS, agentError } from "./http.ts";

export const DECISION_VERSION = "agent-write-safety-1";

export interface TradeDerived {
  pnl_cents: number | null;
  result_r: number | null;
  risk_cents: number | null;
  risk_r: number | null;
  r_size_cents: number;
  r_size_source: "trade" | "account" | "prefs";
  stated_risk_r: number | null;
  hold_seconds: number | null;
  session_date: string;
}

export interface AccountDerived {
  balance_cents: number;
  realized_cents: number;
  adjustments_cents: number;
  drawdown_cents: number;
  closed_trades: number;
  open_trades: number;
  from_journal_gross: true;
}

export function writeDecision(code: string): Pick<AgentDispatch, "decisionCode" | "decisionVersion"> {
  return { decisionCode: code, decisionVersion: DECISION_VERSION };
}

export async function versionMatches(
  commands: JournalCommands,
  route: Extract<AgentRoute, { kind: "update" }>,
  expected: string | undefined,
  failureFn: (error: PersistError, type: CollectionKey, id: string | undefined) => AgentDispatch,
): Promise<AgentDispatch | null> {
  if (!expected) return null;
  const current = await commands.read(route.type, route.id);
  if (!current.ok) return failureFn(current.error, route.type, route.id);
  if (current.value.meta.updated_at !== expected) {
    const result = agentError("conflict", "The record changed since it was read. Re-read it and retry with its current version.");
    return { status: result.status, body: result.body, recordType: route.type, recordId: route.id, outcome: "conflict", ...writeDecision("optimistic_concurrency") };
  }
  return null;
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function notFoundHint(pathname: string): string {
  const rec = /^\/api\/v1\/records\/([^/]+)(?:\/|$)/.exec(pathname);
  if (rec) {
    const raw = decodeRouteParam(rec[1]) ?? rec[1];
    const key = raw.toLowerCase();
    if (key === "candles") return 'No collection "candles" under /records. Use GET /api/v1/candles (symbol, from, to, timeframe), and see GET /api/v1/guide.';
    if (key === "levels") return 'No collection "levels" under /records. Use GET /api/v1/levels (symbol, session_date, as_of?), and see GET /api/v1/guide.';
    if (key === "settings" || key === "preferences" || key === "prefs" || key === "user_prefs" || key === "user_preferences") {
      return "Settings and preferences are not under /records. Use GET/PUT /api/v1/singletons/prefs, and see GET /api/v1/guide.";
    }
    if (key === "mood_registry" || key === "tag_registry") {
      return `Use GET/PUT /api/v1/singletons/${key} instead of /records/${key}. See GET /api/v1/guide.`;
    }
    if (key === "vocabulary" || key === "tags" || key === "setup_tags" || key === "execution_tags") {
      return `Use GET /api/v1/vocabulary instead of /records/${key}. See GET /api/v1/guide.`;
    }
    if (key === "guide" || key === "house_rules") return `Use GET /api/v1/guide instead of /records/${key}.`;
    if (key === "prompt_library") {
      return `prompt_library is not exposed in the v1 agent API. Valid collections: ${COLLECTION_KEYS.join(", ")}. See GET /api/v1/guide.`;
    }
    if (isCollectionKey(raw)) return `Route not found for collection "${raw}". Check method and path in GET /api/v1/guide or GET /api/v1/openapi.json.`;
    return `Unknown collection. Valid collections: ${COLLECTION_KEYS.join(", ")}. For candles or levels use /api/v1/candles or /api/v1/levels; see GET /api/v1/guide.`;
  }
  const sing = /^\/api\/v1\/singletons\/([^/]+)(?:\/|$)/.exec(pathname);
  if (sing) {
    const raw = decodeRouteParam(sing[1]) ?? sing[1];
    const key = raw.toLowerCase();
    if (key === "settings" || key === "preferences" || key === "user_prefs" || key === "user_preferences") {
      return `Unknown singleton "${key}". Use /api/v1/singletons/prefs instead (valid singletons: ${SINGLETON_KEYS.join(", ")}). See GET /api/v1/guide.`;
    }
    if (key === "prompt_library") {
      return `Singleton "prompt_library" is not exposed in the v1 agent API. Valid singletons: ${SINGLETON_KEYS.join(", ")}. See GET /api/v1/guide.`;
    }
    if (key === "vocabulary") return "Use GET /api/v1/vocabulary instead of /api/v1/singletons/vocabulary. See GET /api/v1/guide.";
    if (key === "tags" || key === "tag_defs") return "Use /api/v1/singletons/tag_registry (or GET /api/v1/vocabulary for active tags). See GET /api/v1/guide.";
    if (isSingletonKey(raw)) return `Singleton "${raw}" found, but check method (GET/PUT) in GET /api/v1/guide.`;
    return `Unknown singleton. Valid singletons: ${SINGLETON_KEYS.join(", ")}. See GET /api/v1/guide.`;
  }
  return "Route not found. See GET /api/v1/guide or GET /api/v1/openapi.json.";
}
