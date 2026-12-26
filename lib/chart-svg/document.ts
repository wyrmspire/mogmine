// RM-X4 (docs/32 §7, docs/33 §4): the chart document an agent sends to the SVG renderer, and its validator.
// The document says WHAT to show. Geometry always comes from archived candles, never from this document (it has no OHLC).
import { isIsoTimestamp } from "../agent/http.ts";
import { canonicalSymbol } from "../trades.ts";
import { isRecordId } from "../record-ref.ts";
import type { LevelRole } from "../chart-levels.ts";

export const CHART_TIMEFRAMES = ["1m", "5m", "15m"] as const;
export type ChartTimeframe = (typeof CHART_TIMEFRAMES)[number];
export const LEVEL_ROLES = ["resistance", "support", "adr", "neutral"] as const satisfies readonly LevelRole[];

export const CHART_LIMITS = {
  width: { min: 200, max: 2400 },
  height: { min: 120, max: 1600 },
  maxItems: 50,
  maxPositions: 20,
  emaPeriod: { min: 2, max: 400 },
  maxEmas: 6,
  /** Longest window: 5 days at every timeframe. */
  maxWindowMs: 5 * 86_400_000,
  maxText: 120,
  maxConstituents: 20,
  /** Stop moves or partial exits on one position. */
  maxGrammar: 24,
} as const;

/** How much a drawn item can be trusted (W14, docs/35): recorded fact, a plan, a hypothetical, or an unverified agent note. */
export const TRUTH_CLASSES = ["verified", "plan", "hypothetical", "annotation"] as const;
export type TruthClass = (typeof TRUTH_CLASSES)[number];
/** When canonical levels are resolved: at the trade's entry (what was knowable) or at the end of the chart (hindsight). */
export const LEVELS_AT = ["entry", "chart_end"] as const;
export type LevelsAt = (typeof LEVELS_AT)[number];
/**
 * Opt-in clustering of the resolved canonical levels into shelves and lines (Wave 25 F2,
 * lib/chart-svg/cluster.ts). Absent means every resolved level is drawn as a line, as before.
 * The fields left out take the helper's defaults (5 points, 14 objects).
 */
export interface ClusterShelvesRequest {
  threshold_points?: number;
  max_objects?: number;
}
/** A drawing's optional time extent (Wave 25 F1): ISO UTC instants bounding where the drawing exists.
 * Either side may be omitted (unbounded on that side). No extent = the drawing spans the render window. */
/** known_at (docs/42): when the level first became knowable. The ray never starts before it:
 * with no explicit from, from = known_at; an explicit from earlier than known_at is refused
 * (drawing a level before it existed is a causal lie, docs/39 invariant 3). */
export interface ChartExtent { from?: string; to?: string; known_at?: string }
export interface ChartLevelInput extends ChartExtent { price: number; label: string; role: LevelRole; truth?: TruthClass }
/** A canonical level named by key (pdh_globex, pdh_rth, onh, ...). The server resolves its price at the chart's time. */
export const LEVEL_KEY = /^[a-z][a-z0-9_]{0,23}$/;
export interface ChartLevelKeyInput extends ChartExtent { key: string }
export interface ChartShelfInput extends ChartExtent { low: number; high: number; label: string; constituents: string[] }
export interface ChartStopMoveInput { price: number; at: string }
export interface ChartPartialExitInput { price: number; at: string; qty?: number }
export interface ChartPositionInput {
  entry: number; stop?: number; target?: number; exit?: number;
  side: "long" | "short"; entry_at: string; exit_at?: string; truth?: TruthClass;
  /** Stated stop movements after entry (the stepped stop path, docs/15 §3). The server fills these from a stored trade. */
  stop_moves?: ChartStopMoveInput[];
  /** Partial exit fills between entry and the final exit. `qty` is size: Shield strips it (see seal.ts). */
  partial_exits?: ChartPartialExitInput[];
}
export interface ChartAnnotationInput { at: string; price: number; text: string; truth?: TruthClass }

export interface ChartDocument {
  symbol: string;
  timeframe: ChartTimeframe;
  /** ISO UTC, inclusive. */
  from: string;
  /** ISO UTC, exclusive. */
  to: string;
  width: number;
  height: number;
  theme?: "dark" | "light";
  title?: string;
  /** Positions and framing come from this stored trade. */
  trade_id?: string;
  /** A Practice pass: `to`, bars, indicators, levels and marks are cut at its cursor. */
  practice_session_id?: string;
  /** Removes dollars, size and quantity from every text, the metadata and the telemetry. */
  shield?: boolean;
  /** Scenario causal honesty (docs/42): the decision instant; drawn as a marker, must lie in [from, to). */
  decision_at?: string;
  /** The last bar is still forming, this many minutes in (0 < elapsed < timeframe minutes).
   * It renders hollow/dashed and is named in the header; absent = every bar is closed. */
  forming_bar_elapsed_minutes?: number;
  /** Canonical levels to resolve at the chart's time: sent top-level as key strings or `{ key }`
   * objects, or harvested from `layers.levels` entries of the form `{ key }`; each entry may
   * carry a time extent, which is carried onto the resolved level. */
  level_keys?: ChartLevelKeyInput[];
  /** Cluster the resolved canonical levels into shelves + lines instead of drawing every one as a line. */
  cluster_shelves?: ClusterShelvesRequest;
  /** Default "entry" with a trade_id, otherwise "chart_end". */
  levels_at?: LevelsAt;
  layers: {
    candles?: boolean;
    volume?: "overlay" | "pane" | false;
    vwap?: boolean;
    vwap_bands?: boolean;
    weekly_vwap?: boolean;
    overnight_vwap?: boolean;
    value_area?: boolean;
    opening_range?: 15 | 30;
    settlement_zone?: boolean;
    settlement_half_width?: number;
    /** QQE/MomoTV oscillator pane under the price plot (fixed 0-100 scale, bands 33/50/67). */
    qqe?: boolean;
    /** Faint vertical lines at the 08:30 open, noon and 15:00 close (Central). Drawn unless this is false. */
    session_marks?: boolean;
    /** Indicator standard (MogSort ux/2026-12-25-indicator-standard.md, Chris 2026-12-25):
     * the standard set is the DEFAULT. Absent = standard applies: parse fills vwap,
     * vwap_bands, weekly_vwap, ema [20, 200], qqe and volume "overlay" for any key the
     * document did not name. A named key (including false) is that layer's opt-out and is
     * preserved as written. `standard: false` opts the whole picture out (non-trade
     * pictures); the opt-out is carried on the parsed document, never silently dropped. */
    standard?: boolean;
    ema?: number[];
    levels?: ChartLevelInput[];
    shelves?: ChartShelfInput[];
    positions?: ChartPositionInput[];
    annotations?: ChartAnnotationInput[];
  };
}

export type ChartDocumentParse = { ok: true; value: ChartDocument } | { ok: false; error: string };

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const price = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e7;
/** Every top-level field the validator accepts; OpenAPI parity test reads this (docs/42 gap 4). */
export const CHART_DOCUMENT_KEYS = ["symbol", "timeframe", "from", "to", "width", "height", "theme", "title", "layers", "trade_id", "practice_session_id", "shield", "levels_at", "level_keys", "cluster_shelves", "decision_at", "forming_bar_elapsed_minutes"];
export const TIMEFRAME_MINUTES_DOC: Record<ChartTimeframe, number> = { "1m": 1, "5m": 5, "15m": 15 };
/** Agents may label an item plan, hypothetical or annotation. "verified" is stamped by the server (stored trade, canonical level), never accepted from input. */
function truthOf(row: Rec, where: string): TruthClass | undefined | { error: string } {
  if (row.truth === undefined) return undefined;
  return row.truth === "plan" || row.truth === "hypothetical" || row.truth === "annotation" ? row.truth : { error: `${where}.truth must be "plan", "hypothetical" or "annotation" ("verified" is set by the server).` };
}
/** Every layers.* field the validator accepts; OpenAPI parity test reads this (docs/42 gap 4). */
export const CHART_LAYER_KEYS = ["candles", "volume", "vwap", "vwap_bands", "weekly_vwap", "overnight_vwap", "value_area", "opening_range", "settlement_zone", "settlement_half_width", "qqe", "session_marks", "ema", "levels", "shelves", "positions", "annotations", "standard"];

function unknownKey(obj: Rec, allowed: readonly string[], where: string): string | null {
  const bad = Object.keys(obj).find((key) => !allowed.includes(key));
  return bad === undefined ? null : `${where}: unknown field "${bad}".`;
}

function text(v: unknown, where: string, required = true): string | { error: string } {
  if (v === undefined && !required) return "";
  if (typeof v !== "string" || (required && v.trim() === "")) return { error: `${where} must be a non-empty string.` };
  if (v.length > CHART_LIMITS.maxText) return { error: `${where} is at most ${CHART_LIMITS.maxText} characters.` };
  return v;
}

function list(v: unknown, where: string, max: number): Rec[] | string {
  if (!Array.isArray(v)) return `${where} must be an array.`;
  if (v.length > max) return `${where} has at most ${max} entries.`;
  if (!v.every(isRec)) return `${where} entries must be objects.`;
  return v;
}

function iso(v: unknown, where: string): number | string {
  if (typeof v !== "string" || !isIsoTimestamp(v)) return `${where} must be an ISO-8601 time with a zone, for example 2026-11-23T14:00:00Z.`;
  return Date.parse(v);
}

/** A drawing's optional time extent: each present side must be a valid ISO instant, and from must be
 * before to. Normalized to UTC ISO strings, like every other instant in the document. */
function extentOf(row: Rec, where: string): ChartExtent | { error: string } {
  const out: ChartExtent = {};
  let fromMs: number | undefined;
  let toMs: number | undefined;
  if (row.from !== undefined) {
    const v = iso(row.from, `${where}.from`);
    if (typeof v === "string") return { error: v };
    fromMs = v;
    out.from = new Date(v).toISOString();
  }
  if (row.to !== undefined) {
    const v = iso(row.to, `${where}.to`);
    if (typeof v === "string") return { error: v };
    toMs = v;
    out.to = new Date(v).toISOString();
  }
  if (fromMs !== undefined && toMs !== undefined && fromMs >= toMs) return { error: `${where}.from must be before ${where}.to.` };
  if (row.known_at !== undefined) {
    const v = iso(row.known_at, `${where}.known_at`);
    if (typeof v === "string") return { error: v };
    if (fromMs !== undefined && fromMs < v) return { error: `${where}.from must not be before ${where}.known_at (a level cannot draw before it was knowable).` };
    if (toMs !== undefined && v >= toMs) return { error: `${where}.known_at must be before ${where}.to.` };
    out.known_at = new Date(v).toISOString();
    if (out.from === undefined) out.from = out.known_at;
  }
  return out;
}

/** Validates an untrusted chart document and returns a normalized copy (canonical symbol, UTC ISO times, defaults filled). */
export function parseChartDocument(raw: unknown): ChartDocumentParse {
  const fail = (error: string): ChartDocumentParse => ({ ok: false, error });
  if (!isRec(raw)) return fail("The chart document must be a JSON object.");
  const extra = unknownKey(raw, CHART_DOCUMENT_KEYS, "document");
  if (extra) return fail(extra);
  const symbol = canonicalSymbol(typeof raw.symbol === "string" ? raw.symbol : "");
  if (!symbol) return fail("symbol must be a supported contract, for example MES or MNQ.");
  if (!(CHART_TIMEFRAMES as readonly unknown[]).includes(raw.timeframe)) return fail('timeframe must be "1m", "5m" or "15m".');
  const timeframe = raw.timeframe as ChartTimeframe;
  const from = iso(raw.from, "from");
  const to = iso(raw.to, "to");
  if (typeof from === "string") return fail(from);
  if (typeof to === "string") return fail(to);
  if (from >= to) return fail("from must be before to.");
  if (to - from > CHART_LIMITS.maxWindowMs) return fail("The window is at most 5 days.");
  const { width, height } = raw;
  const w = CHART_LIMITS.width;
  const h = CHART_LIMITS.height;
  if (!Number.isInteger(width) || (width as number) < w.min || (width as number) > w.max) return fail(`width must be a whole number from ${w.min} to ${w.max}.`);
  if (!Number.isInteger(height) || (height as number) < h.min || (height as number) > h.max) return fail(`height must be a whole number from ${h.min} to ${h.max}.`);
  if (raw.theme !== undefined && raw.theme !== "dark" && raw.theme !== "light") return fail('theme must be "dark" or "light".');
  const title = text(raw.title, "title", false);
  if (typeof title !== "string") return fail(title.error);
  if (!isRec(raw.layers)) return fail("layers must be an object.");
  const layersIn = raw.layers;
  const badLayer = unknownKey(layersIn, CHART_LAYER_KEYS, "layers");
  if (badLayer) return fail(badLayer);

  const layers: ChartDocument["layers"] = {};
  const levelKeys: ChartLevelKeyInput[] = [];
  for (const key of ["trade_id", "practice_session_id"] as const) {
    if (raw[key] !== undefined && !isRecordId(raw[key])) return fail(`${key} must be a record id.`);
  }
  if (raw.levels_at !== undefined && !(LEVELS_AT as readonly unknown[]).includes(raw.levels_at)) return fail('levels_at must be "entry" or "chart_end".');
  if (raw.shield !== undefined && typeof raw.shield !== "boolean") return fail("shield must be true or false.");
  let clusterShelves: ClusterShelvesRequest | undefined;
  if (raw.cluster_shelves !== undefined) {
    if (raw.cluster_shelves === true) {
      clusterShelves = {};
    } else if (isRec(raw.cluster_shelves)) {
      const badField = unknownKey(raw.cluster_shelves, ["threshold_points", "max_objects"], "cluster_shelves");
      if (badField) return fail(badField);
      const { threshold_points: tp, max_objects: mo } = raw.cluster_shelves;
      if (tp !== undefined && (typeof tp !== "number" || !Number.isFinite(tp) || tp <= 0 || tp > 500)) return fail("cluster_shelves.threshold_points must be a number above 0 and at most 500.");
      if (mo !== undefined && (!Number.isInteger(mo) || (mo as number) < 1 || (mo as number) > CHART_LIMITS.maxItems)) return fail(`cluster_shelves.max_objects must be a whole number from 1 to ${CHART_LIMITS.maxItems}.`);
      clusterShelves = { ...(tp !== undefined ? { threshold_points: tp as number } : {}), ...(mo !== undefined ? { max_objects: mo as number } : {}) };
    } else {
      return fail('cluster_shelves must be true or an object with "threshold_points" and/or "max_objects".');
    }
  }
  if (raw.level_keys !== undefined) {
    // Top-level canonical keys, in the two spellings the resolver accepts: a bare key string,
    // or { key } with an optional from/to extent (the layers.levels { key } form). Both feed
    // the one levelKeys list the assembly below dedupes, so the spellings cannot drift.
    if (!Array.isArray(raw.level_keys)) return fail("level_keys must be an array of canonical level keys.");
    if (raw.level_keys.length > CHART_LIMITS.maxItems) return fail(`level_keys has at most ${CHART_LIMITS.maxItems} entries.`);
    for (const entry of raw.level_keys) {
      if (typeof entry === "string") {
        if (!LEVEL_KEY.test(entry)) return fail("level_keys[] entries are canonical level keys (for example \"pdh_globex\") or { key } objects.");
        levelKeys.push({ key: entry });
        continue;
      }
      if (!isRec(entry)) return fail("level_keys[] entries are canonical level keys (for example \"pdh_globex\") or { key } objects.");
      if (typeof entry.key !== "string" || !LEVEL_KEY.test(entry.key)) return fail("level_keys[].key must be a canonical level key (for example \"pdh_globex\").");
      const extent = extentOf(entry, "level_keys[]");
      if ("error" in extent) return fail(extent.error);
      levelKeys.push({ key: entry.key, ...extent });
    }
  }
  for (const key of ["candles", "vwap", "vwap_bands", "weekly_vwap", "overnight_vwap", "value_area", "settlement_zone", "qqe", "session_marks"] as const) {
    if (layersIn[key] === undefined) continue;
    if (typeof layersIn[key] !== "boolean") return fail(`layers.${key} must be true or false.`);
    layers[key] = layersIn[key] as boolean;
  }
  if (layersIn.opening_range !== undefined) {
    if (layersIn.opening_range !== 15 && layersIn.opening_range !== 30) return fail("layers.opening_range must be 15 or 30 minutes.");
    layers.opening_range = layersIn.opening_range;
  }
  if (layersIn.settlement_half_width !== undefined) {
    if (!price(layersIn.settlement_half_width)) return fail("layers.settlement_half_width must be a positive number.");
    layers.settlement_half_width = layersIn.settlement_half_width;
  }
  if (layersIn.standard !== undefined) {
    if (typeof layersIn.standard !== "boolean") return fail("layers.standard must be true or false.");
    layers.standard = layersIn.standard as boolean;
  }
  if (layersIn.volume !== undefined) {
    if (layersIn.volume !== "overlay" && layersIn.volume !== "pane" && layersIn.volume !== false) return fail('layers.volume must be "overlay", "pane" or false.');
    layers.volume = layersIn.volume;
  }
  if (layersIn.ema !== undefined) {
    const ema = layersIn.ema;
    const p = CHART_LIMITS.emaPeriod;
    if (!Array.isArray(ema) || ema.length > CHART_LIMITS.maxEmas || !ema.every((n) => Number.isInteger(n) && n >= p.min && n <= p.max)) {
      return fail(`layers.ema must be up to ${CHART_LIMITS.maxEmas} whole periods from ${p.min} to ${p.max}.`);
    }
    layers.ema = [...new Set(ema as number[])];
  }
  const cap = CHART_LIMITS.maxItems;
  if (layersIn.levels !== undefined) {
    const rows = list(layersIn.levels, "layers.levels", cap);
    if (typeof rows === "string") return fail(rows);
    layers.levels = [];
    for (const row of rows) {
      const extent = extentOf(row, "levels[]");
      if ("error" in extent) return fail(extent.error);
      if (row.key !== undefined) {
        if (typeof row.key !== "string" || !LEVEL_KEY.test(row.key) || row.price !== undefined) return fail("levels[] is either { key } (a canonical level key) or { price, label, role }; either form may carry from/to/known_at.");
        levelKeys.push({ key: row.key, ...extent });
        continue;
      }
      const label = text(row.label, "levels[].label");
      if (typeof label !== "string") return fail(label.error);
      if (!price(row.price)) return fail("levels[].price must be a positive number.");
      if (!(LEVEL_ROLES as readonly unknown[]).includes(row.role)) return fail(`levels[].role must be one of ${LEVEL_ROLES.join(", ")}.`);
      const truth = truthOf(row, "levels[]");
      if (truth && typeof truth !== "string") return fail(truth.error);
      layers.levels.push({ price: row.price, label, role: row.role as LevelRole, ...(truth ? { truth } : {}), ...extent });
    }
  }
  if (layersIn.shelves !== undefined) {
    const rows = list(layersIn.shelves, "layers.shelves", cap);
    if (typeof rows === "string") return fail(rows);
    layers.shelves = [];
    for (const row of rows) {
      const label = text(row.label, "shelves[].label");
      if (typeof label !== "string") return fail(label.error);
      if (!price(row.low) || !price(row.high) || row.low >= row.high) return fail("shelves[] needs positive prices with low below high.");
      const cons = row.constituents ?? [];
      if (!Array.isArray(cons) || cons.length > CHART_LIMITS.maxConstituents || !cons.every((c) => typeof c === "string" && c.length <= 60)) {
        return fail(`shelves[].constituents is at most ${CHART_LIMITS.maxConstituents} strings of 60 characters.`);
      }
      const extent = extentOf(row, "shelves[]");
      if ("error" in extent) return fail(extent.error);
      layers.shelves.push({ low: row.low, high: row.high, label, constituents: cons as string[], ...extent });
    }
  }
  if (layersIn.positions !== undefined) {
    const rows = list(layersIn.positions, "layers.positions", CHART_LIMITS.maxPositions);
    if (typeof rows === "string") return fail(rows);
    layers.positions = [];
    for (const row of rows) {
      if (row.side !== "long" && row.side !== "short") return fail('positions[].side must be "long" or "short".');
      if (!price(row.entry)) return fail("positions[].entry must be a positive number.");
      for (const key of ["stop", "target", "exit"] as const) {
        if (row[key] !== undefined && !price(row[key])) return fail(`positions[].${key} must be a positive number.`);
      }
      const entryAt = iso(row.entry_at, "positions[].entry_at");
      if (typeof entryAt === "string") return fail(entryAt);
      if ((row.exit === undefined) !== (row.exit_at === undefined)) return fail("positions[].exit and exit_at go together.");
      if (row.exit_at !== undefined) {
        const exitAt = iso(row.exit_at, "positions[].exit_at");
        if (typeof exitAt === "string") return fail(exitAt);
        if (exitAt < entryAt) return fail("positions[].exit_at must not be before entry_at.");
      }
      const position: ChartPositionInput = { side: row.side, entry: row.entry, entry_at: new Date(entryAt).toISOString() };
      if (row.stop !== undefined) position.stop = row.stop as number;
      if (row.target !== undefined) position.target = row.target as number;
      if (row.exit !== undefined) { position.exit = row.exit as number; position.exit_at = new Date(Date.parse(row.exit_at as string)).toISOString(); }
      const truth = truthOf(row, "positions[]");
      if (truth && typeof truth !== "string") return fail(truth.error);
      if (truth) position.truth = truth;
      for (const key of ["stop_moves", "partial_exits"] as const) {
        if (row[key] === undefined) continue;
        const rowsIn = list(row[key], `positions[].${key}`, CHART_LIMITS.maxGrammar);
        if (typeof rowsIn === "string") return fail(rowsIn);
        const items: Array<{ price: number; at: string; qty?: number }> = [];
        for (const item of rowsIn) {
          if (!price(item.price)) return fail(`positions[].${key}[].price must be a positive number.`);
          const at = iso(item.at, `positions[].${key}[].at`);
          if (typeof at === "string") return fail(at);
          const parsedItem: { price: number; at: string; qty?: number } = { price: item.price, at: new Date(at).toISOString() };
          if (key === "partial_exits" && item.qty !== undefined) {
            if (!Number.isInteger(item.qty) || (item.qty as number) < 1) return fail("positions[].partial_exits[].qty must be a whole number of 1 or more.");
            parsedItem.qty = item.qty as number;
          }
          items.push(parsedItem);
        }
        items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        if (items.length) position[key] = items;
      }
      layers.positions.push(position);
    }
  }
  if (layersIn.annotations !== undefined) {
    const rows = list(layersIn.annotations, "layers.annotations", cap);
    if (typeof rows === "string") return fail(rows);
    layers.annotations = [];
    for (const row of rows) {
      const at = iso(row.at, "annotations[].at");
      if (typeof at === "string") return fail(at);
      const t = text(row.text, "annotations[].text");
      if (typeof t !== "string") return fail(t.error);
      if (!price(row.price)) return fail("annotations[].price must be a positive number.");
      const truth = truthOf(row, "annotations[]");
      if (truth && typeof truth !== "string") return fail(truth.error);
      layers.annotations.push({ at: new Date(at).toISOString(), price: row.price, text: t, ...(truth ? { truth } : {}) });
    }
  }
  // Indicator standard default (see layers.standard above): fill only keys the
  // document did not name, so an explicit false stays an opt-out on the record.
  if (layers.standard !== false) {
    if (layers.vwap === undefined) layers.vwap = true;
    if (layers.vwap_bands === undefined) layers.vwap_bands = true;
    if (layers.weekly_vwap === undefined) layers.weekly_vwap = true;
    if (layers.ema === undefined) layers.ema = [20, 200];
    if (layers.qqe === undefined) layers.qqe = true;
    if (layers.session_marks === undefined) layers.session_marks = true;
    if (layers.volume === undefined) layers.volume = "overlay";
  }
  const value: ChartDocument = {
    symbol, timeframe, from: new Date(from).toISOString(), to: new Date(to).toISOString(),
    width: width as number, height: height as number, theme: raw.theme === "light" ? "light" : "dark",
    layers: { candles: true, ...layers },
  };
  if (title) value.title = title;
  if (raw.decision_at !== undefined) {
    const v = iso(raw.decision_at, "decision_at");
    if (typeof v === "string") return fail(v);
    if (v < from || v >= to) return fail("decision_at must lie inside the window [from, to).");
    value.decision_at = new Date(v).toISOString();
  }
  if (raw.forming_bar_elapsed_minutes !== undefined) {
    const e = raw.forming_bar_elapsed_minutes;
    const tfMin = TIMEFRAME_MINUTES_DOC[timeframe];
    if (typeof e !== "number" || !Number.isFinite(e) || e <= 0 || e >= tfMin) return fail(`forming_bar_elapsed_minutes must be above 0 and below the ${timeframe} bar length (${tfMin}).`);
    value.forming_bar_elapsed_minutes = e;
  }
  if (raw.trade_id !== undefined) value.trade_id = raw.trade_id as string;
  if (raw.practice_session_id !== undefined) value.practice_session_id = raw.practice_session_id as string;
  if (raw.shield === true) value.shield = true;
  if (raw.levels_at !== undefined) value.levels_at = raw.levels_at as LevelsAt;
  if (clusterShelves) value.cluster_shelves = clusterShelves;
  if (levelKeys.length) value.level_keys = [...new Map(levelKeys.map((e) => [`${e.key}|${e.from ?? ""}|${e.to ?? ""}|${e.known_at ?? ""}`, e])).values()];
  return { ok: true, value };
}
