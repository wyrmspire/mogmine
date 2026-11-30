// Mood Shape: the trader's discretionary and emotional state on one trade, drawn as a soft radar blob.
// Pure: no I/O, no DOM, no clock (callers pass `now`).
//
// Truth and derivation (docs/15 §3.1, "events are the truth"):
// - The trader's notes and voice transcripts are the source. A score is a derived, versioned record
//   (`MoodRecord`) that names the spoke set it was made against, its source and its evidence.
// - Records are append-only. The newest user value for a spoke wins over any AI value, whenever either
//   was written (UX-33, guardrail 11). Execution tags only seed a default where nothing is recorded.
// - A spoke with no score is unknown (`null`), never 0. It is drawn dashed and left out of all math.
//
// No table and no migration until OD-30 is settled. See docs/18.

import type { MoodSuggestion } from "./drills.ts";
import type { AccountScopeOptions } from "./split-stats.ts";
import type { TradeRecord } from "./trades.ts";

export { moodPath, scoreAtPoint, scoreRadius, spokeAngle } from "./day-card.ts";
export type { MoodGeometry, MoodPathOptions, MoodPoint } from "./day-card.ts";
export { LOCAL_MOOD_MODEL, moodSourceText, parseMoodSuggestion, rescoreForNewSpoke, suggestMoodFromText } from "./drills.ts";
export type { MoodSuggestion, ParseMoodResult } from "./drills.ts";
export { moodOutcomeStats, moodSimilarity, similarTrades, summarizeR } from "./split-stats.ts";
export type { MoodGroupShape, MoodOutcomeStats, MoodSimilarity, RSummary, SimilarTrade, SimilarTradesOptions, SimilarTradesResult } from "./split-stats.ts";

export type MoodSource = "user" | "voice_ai";
/** Where a resolved value came from. `tag` is a default read from execution tags, never stored. */
export type MoodOrigin = MoodSource | "tag";
/** Whether a score was captured before the exit (decision time) or after it (hindsight can leak in). */
export type MoodPhase = "pre_exit" | "post_exit" | "unknown";

export interface MoodSpoke {
  /** Stable key, e.g. `fomo`. Never reused for another meaning. */
  id: string;
  label: string;
  /** Short axis label for small shapes. */
  short: string;
  /** Registry version that added this spoke. Records older than this cannot have scored it. */
  added_in_version: number;
}

export interface MoodSpokeRegistry {
  version: number;
  spokes: MoodSpoke[];
}

/** Standard score assigned by one-tap capture at entry or pre-exit (docs/19 §4, OD-39 c). */
export const ONE_TAP_MOOD_SCORE = 0.8;

/** Concise chip label for one-tap mood selection (e.g. "Calm" instead of "Calm / patience"). */
export function spokeChipLabel(spoke: Pick<MoodSpoke, "id" | "label">): string {
  return spoke.id === "calm" ? "Calm" : spoke.label;
}

/**
 * Starting spokes (owner to confirm, OD-39). Ordered so opposites face each other on the ring:
 * calm ↔ FOMO, confidence ↔ fear, hope ↔ frustration.
 */
export const DEFAULT_MOOD_REGISTRY: MoodSpokeRegistry = {
  version: 1,
  spokes: [
    { id: "calm", label: "Calm / patience", short: "Calm", added_in_version: 1 },
    { id: "confidence", label: "Confidence", short: "Conf", added_in_version: 1 },
    { id: "hope", label: "Hope", short: "Hope", added_in_version: 1 },
    { id: "fomo", label: "FOMO", short: "FOMO", added_in_version: 1 },
    { id: "fear", label: "Fear", short: "Fear", added_in_version: 1 },
    { id: "frustration", label: "Frustration", short: "Frus", added_in_version: 1 },
  ],
};

/** Execution tags that seed a default score when nothing is recorded for that spoke (docs/03 §2A). */
export const MOOD_TAG_SEEDS: Record<string, { spoke: string; value: number }> = {
  "A+ Patience": { spoke: "calm", value: 0.8 },
  "Chased Entry": { spoke: "fomo", value: 0.8 },
  "Cut Early": { spoke: "fear", value: 0.7 },
  "Moved Stop": { spoke: "hope", value: 0.7 },
  Revenge: { spoke: "frustration", value: 0.8 },
};

/** Occurrences (distinct trades) before a new emotion is offered as a spoke (owner to confirm, OD-39). */
export const DEFAULT_CANDIDATE_THRESHOLD = 3;
/** Fewest trades before a comparison is shown as more than "not enough data yet". */
export const MIN_MOOD_SAMPLE = 20;
/** A spoke dominates when it is at least this high and this far above the next one. */
export const MOOD_DOMINANT_MIN = 0.5;
export const MOOD_DOMINANT_MARGIN = 0.15;
/** Scored spokes within this range of each other read as a balanced (round) shape. */
export const MOOD_DOMINANCE_SPREAD = 0.25;
/** Fewest spokes two trades must both have scored before their shapes are compared. */
export const MIN_SPOKE_OVERLAP = 3;

/** A derived, versioned score record. Append-only: a correction is a new record. */
export interface MoodRecord {
  id: string;
  trade_id: string;
  spoke_set_version: number;
  /** 0–1 per spoke. `null` only on a user record: the trader set that spoke back to unknown. */
  scores: Record<string, number | null>;
  /** Short quote from the source text for each scored spoke. Always present on `voice_ai` scores. */
  evidence: Record<string, string>;
  source: MoodSource;
  /** Parser or model that made a `voice_ai` record. Null for the trader's own. */
  model: string | null;
  /** When the feeling was experienced or stated to apply (e.g. historical entry timestamp). */
  captured_at: string | null;
  /** True wall-clock timestamp when this record was captured/entered on device (UX-e, Invariant 5b). */
  recorded_at?: string;
  created_at: string;
}

export function clampScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** `Overconfidence after a win` → `overconfidence-after-a-win`. */
export function spokeIdFor(label: string) {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function spokeById(registry: MoodSpokeRegistry, id: string) {
  return registry.spokes.find((spoke) => spoke.id === id) ?? null;
}

/**
 * Before or after the exit, from when the feeling was captured. An open trade's captures are pre-exit.
 * An unknown capture time is `unknown`, never guessed.
 */
export function capturePhase(record: Pick<MoodRecord, "captured_at">, trade: Pick<TradeRecord, "exit_time">): MoodPhase {
  if (record.captured_at == null) return "unknown";
  const captured = Date.parse(record.captured_at);
  if (!Number.isFinite(captured)) return "unknown";
  if (trade.exit_time == null) return "pre_exit";
  const exit = Date.parse(trade.exit_time);
  if (!Number.isFinite(exit)) return "unknown";
  return captured < exit ? "pre_exit" : "post_exit";
}

export interface ResolvedSpoke {
  spoke: MoodSpoke;
  value: number | null;
  origin: MoodOrigin | null;
  evidence: string | null;
  phase: MoodPhase;
  record_id: string | null;
}

export interface MoodVector {
  trade_id: string;
  spoke_set_version: number;
  spokes: string[];
  values: Array<number | null>;
  detail: ResolvedSpoke[];
}

export interface MoodVectorOptions extends AccountScopeOptions {
  /** `pre_exit`: only scores captured before the exit, and no tag defaults (tags carry no time). */
  phase?: "any" | "pre_exit";
  /** Account R sizes and prefs for the R outcome of each trade (omit for the default R size). */
  rSize?: AccountScopeOptions;
}

const byCreated = (a: MoodRecord, b: MoodRecord) => Date.parse(a.created_at) - Date.parse(b.created_at);

/**
 * The trade's score vector over the registry's current spokes.
 * Per spoke: newest user value, else newest AI value, else a tag default, else unknown (null).
 */
export function moodVector(
  trade: Pick<TradeRecord, "id" | "exit_time" | "quick_tags">,
  records: MoodRecord[],
  registry: MoodSpokeRegistry,
  options: MoodVectorOptions = {},
): MoodVector {
  const phaseFilter = options.phase ?? "any";
  const own = records
    .filter((record) => record.trade_id === trade.id)
    .filter((record) => phaseFilter === "any" || capturePhase(record, trade) === "pre_exit")
    .sort(byCreated);
  const detail = registry.spokes.map((spoke): ResolvedSpoke => {
    const latest = (source: MoodSource) => {
      for (let index = own.length - 1; index >= 0; index -= 1) {
        const record = own[index];
        if (record.source !== source || !(spoke.id in record.scores)) continue;
        const value = record.scores[spoke.id];
        // An AI record never says "unknown"; a user record may.
        if (value == null && source === "voice_ai") continue;
        return record;
      }
      return null;
    };
    const fromRecord = (record: MoodRecord): ResolvedSpoke => {
      const value = record.scores[spoke.id];
      return {
        spoke,
        value: value == null ? null : clampScore(value),
        origin: value == null ? null : record.source,
        evidence: record.evidence[spoke.id] ?? null,
        phase: capturePhase(record, trade),
        record_id: record.id,
      };
    };
    const user = latest("user");
    if (user) return fromRecord(user);
    const ai = latest("voice_ai");
    if (ai) return fromRecord(ai);
    if (phaseFilter === "any") {
      const seeds = trade.quick_tags.map((tag) => ({ tag, seed: MOOD_TAG_SEEDS[tag] })).filter((item) => item.seed?.spoke === spoke.id);
      if (seeds.length) {
        const best = seeds.reduce((a, b) => (b.seed.value > a.seed.value ? b : a));
        return { spoke, value: best.seed.value, origin: "tag", evidence: best.tag, phase: "unknown", record_id: null };
      }
    }
    return { spoke, value: null, origin: null, evidence: null, phase: "unknown", record_id: null };
  });
  return {
    trade_id: trade.id,
    spoke_set_version: registry.version,
    spokes: detail.map((item) => item.spoke.id),
    values: detail.map((item) => item.value),
    detail,
  };
}

export function knownCount(vector: Pick<MoodVector, "values">) {
  return vector.values.filter((value) => value != null).length;
}

/** The spoke that pulls the shape, or null when the state is balanced or unknown. */
export function dominantSpoke(vector: Pick<MoodVector, "spokes" | "values">): string | null {
  const known = vector.spokes.map((id, index) => ({ id, value: vector.values[index] })).filter((item): item is { id: string; value: number } => item.value != null);
  if (!known.length) return null;
  known.sort((a, b) => b.value - a.value);
  const [top, next] = known;
  if (top.value < MOOD_DOMINANT_MIN) return null;
  if (next && top.value - next.value < MOOD_DOMINANT_MARGIN) return null;
  return top.id;
}

function level(value: number) {
  return value >= 0.67 ? "high" : value <= 0.33 ? "low" : "moderate";
}

/**
 * Plain description of the shape. Describes, never judges (UX-67): "FOMO high", not "You chased".
 */
export function describeMood(vector: MoodVector): string {
  const known = vector.detail.filter((item): item is ResolvedSpoke & { value: number } => item.value != null);
  if (!known.length) return "No mood recorded";
  const dominant = dominantSpoke(vector);
  const sorted = [...known].sort((a, b) => b.value - a.value);
  const parts = sorted.slice(0, 2).map((item) => `${item.spoke.label} ${level(item.value)}`);
  const unknown = vector.values.length - known.length;
  // "Balanced" only when the scored spokes sit close together; two strong feelings are not balance.
  const spread = sorted[0].value - sorted[sorted.length - 1].value;
  const lead = !dominant && known.length >= 3 && spread < MOOD_DOMINANCE_SPREAD ? `Balanced · ${parts.join(" · ")}` : parts.join(" · ");
  return unknown ? `${lead} · ${unknown} not scored` : lead;
}


/** Spokes the trader has set by hand on this trade. AI never writes these (UX-33). */
export function userSetSpokes(tradeId: string, records: MoodRecord[]) {
  const set = new Set<string>();
  for (const record of records) {
    if (record.trade_id !== tradeId || record.source !== "user") continue;
    for (const key of Object.keys(record.scores)) set.add(key);
  }
  return set;
}

/**
 * Turn an accepted suggestion into a `voice_ai` record. Spokes the trader already set are dropped, so
 * an AI score can never replace a user score. Pass `spokes` to accept only some. Null when nothing is left.
 */
export function acceptSuggestion(suggestion: MoodSuggestion, records: MoodRecord[], meta: { id: string; now: string; spokes?: string[] }): MoodRecord | null {
  const mine = userSetSpokes(suggestion.trade_id, records);
  const wanted = meta.spokes ? new Set(meta.spokes) : null;
  const scores: Record<string, number> = {};
  const evidence: Record<string, string> = {};
  for (const [spoke, value] of Object.entries(suggestion.scores)) {
    if (mine.has(spoke) || (wanted && !wanted.has(spoke))) continue;
    scores[spoke] = clampScore(value);
    if (suggestion.evidence[spoke]) evidence[spoke] = suggestion.evidence[spoke];
  }
  if (!Object.keys(scores).length) return null;
  return { id: meta.id, trade_id: suggestion.trade_id, spoke_set_version: suggestion.spoke_set_version, scores, evidence, source: "voice_ai", model: suggestion.model, captured_at: suggestion.captured_at, created_at: meta.now };
}

/**
 * Checks whether a mood score was recorded retrospectively (in hindsight after the trade closed),
 * preserving epistemological separation between contemporaneous feeling and retrospective memory.
 */
export function isRetrospectiveMood(
  record: Pick<MoodRecord, "captured_at"> & { recorded_at?: string; created_at?: string },
  trade: Pick<TradeRecord, "exit_time">,
): boolean {
  if (!trade.exit_time) return false;
  const exitMs = Date.parse(trade.exit_time);
  if (!Number.isFinite(exitMs)) return false;
  const recordedMs = Date.parse(record.recorded_at ?? record.created_at ?? "");
  if (Number.isFinite(recordedMs) && recordedMs > exitMs) return true;
  return false;
}

/** The trader sets one or more spokes (e.g. one-tap mood at entry). */
export function userMoodRecord(
  meta: { id: string; trade_id: string; now: string; captured_at?: string | null; recorded_at?: string | null },
  registry: MoodSpokeRegistry,
  scores: Record<string, number | null>,
): MoodRecord {
  const sanitized: Record<string, number | null> = {};
  for (const [spoke, value] of Object.entries(scores)) {
    sanitized[spoke] = value == null ? null : round2(clampScore(value));
  }
  const recordedAt = meta.recorded_at ?? meta.now;
  return {
    id: meta.id,
    trade_id: meta.trade_id,
    spoke_set_version: registry.version,
    scores: sanitized,
    evidence: {},
    source: "user",
    model: null,
    captured_at: meta.captured_at ?? meta.now,
    recorded_at: recordedAt,
    created_at: meta.now,
  };
}

/** The trader sets one spoke (a drag, or back to unknown with `null`). */
export function userScoreRecord(
  meta: { id: string; trade_id: string; now: string; captured_at?: string | null; recorded_at?: string | null },
  registry: MoodSpokeRegistry,
  spoke: string,
  value: number | null,
): MoodRecord {
  return userMoodRecord(meta, registry, { [spoke]: value });
}

// ---------------------------------------------------------------------------------------------
// Dynamic spokes
// ---------------------------------------------------------------------------------------------

export interface MoodSpokeCandidate {
  id: string;
  label: string;
  /** Distinct trades whose text named it. */
  count: number;
  trade_ids: string[];
  first_seen: string;
  last_seen: string;
  /** The trader said no to "Add spoke?". It is not offered again. */
  dismissed: boolean;
}

/** Count candidate emotions, once per trade. */
export function recordCandidates(list: MoodSpokeCandidate[], labels: string[], tradeId: string, now: string): MoodSpokeCandidate[] {
  const next = list.map((item) => ({ ...item, trade_ids: [...item.trade_ids] }));
  for (const label of labels) {
    const id = spokeIdFor(label);
    if (!id) continue;
    const existing = next.find((item) => item.id === id);
    if (!existing) {
      next.push({ id, label: label.trim(), count: 1, trade_ids: [tradeId], first_seen: now, last_seen: now, dismissed: false });
    } else if (!existing.trade_ids.includes(tradeId)) {
      existing.trade_ids.push(tradeId);
      existing.count = existing.trade_ids.length;
      existing.last_seen = now;
    }
  }
  return next;
}

/** Candidates to offer as "Add spoke?": seen on enough trades, not dismissed, not already a spoke. */
export function readyCandidates(list: MoodSpokeCandidate[], registry: MoodSpokeRegistry, threshold = DEFAULT_CANDIDATE_THRESHOLD) {
  return list.filter((item) => !item.dismissed && item.count >= threshold && !spokeById(registry, item.id));
}

/** A new registry version with one more spoke. Spokes are never removed or renamed in place. */
export function addSpoke(registry: MoodSpokeRegistry, label: string): MoodSpokeRegistry {
  const id = spokeIdFor(label);
  if (!id) throw new Error("A spoke needs a name");
  if (spokeById(registry, id)) return registry;
  const version = registry.version + 1;
  const short = label.trim().replace(/\s+/g, " ").split(" ")[0].slice(0, 5);
  return { version, spokes: [...registry.spokes, { id, label: label.trim(), short, added_in_version: version }] };
}


/** Validate stored records from device storage or a backup. Bad rows are dropped, never repaired by guessing. */
export function sanitizeMoodRecords(raw: unknown): MoodRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): MoodRecord[] => {
    if (!item || typeof item !== "object") return [];
    const record = item as Partial<MoodRecord>;
    if (typeof record.id !== "string" || typeof record.trade_id !== "string" || typeof record.created_at !== "string") return [];
    if (record.source !== "user" && record.source !== "voice_ai") return [];
    if (typeof record.spoke_set_version !== "number" || !record.scores || typeof record.scores !== "object") return [];
    const scores: Record<string, number | null> = {};
    for (const [key, value] of Object.entries(record.scores)) {
      if (value === null && record.source === "user") scores[key] = null;
      else if (typeof value === "number" && Number.isFinite(value)) scores[key] = clampScore(value);
    }
    const evidence: Record<string, string> = {};
    if (record.evidence && typeof record.evidence === "object") {
      for (const [key, value] of Object.entries(record.evidence)) if (typeof value === "string") evidence[key] = value;
    }
    return [{
      id: record.id,
      trade_id: record.trade_id,
      spoke_set_version: record.spoke_set_version,
      scores,
      evidence,
      source: record.source,
      model: typeof record.model === "string" ? record.model : null,
      captured_at: typeof record.captured_at === "string" ? record.captured_at : null,
      created_at: record.created_at,
    }];
  });
}

export function sanitizeRegistry(raw: unknown): MoodSpokeRegistry {
  if (!raw || typeof raw !== "object") return DEFAULT_MOOD_REGISTRY;
  const input = raw as Partial<MoodSpokeRegistry>;
  if (typeof input.version !== "number" || !Array.isArray(input.spokes)) return DEFAULT_MOOD_REGISTRY;
  const spokes = input.spokes.filter((spoke): spoke is MoodSpoke => !!spoke && typeof spoke.id === "string" && typeof spoke.label === "string" && typeof spoke.short === "string" && typeof spoke.added_in_version === "number");
  // The starting spokes are always present, so a damaged file can never drop one.
  const missing = DEFAULT_MOOD_REGISTRY.spokes.filter((spoke) => !spokes.some((item) => item.id === spoke.id));
  return { version: Math.max(input.version, DEFAULT_MOOD_REGISTRY.version), spokes: [...missing, ...spokes] };
}
