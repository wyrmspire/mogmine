// Render manifest (docs/34 P1-3/P1-4): everything needed to re-render a saved chart identically, and to say what it was
// built from. It carries the normalized document, so a re-render needs only the manifest and the archived bars.
import type { RecordRef } from "../record-ref.ts";
import type { Candle } from "../trades.ts";
import type { ChartDocument } from "./document.ts";
import { EMA_SERIES_CALC_VERSION, VWAP_CALC_VERSION } from "./indicators.ts";
import { QQE_MOMO_CALC_VERSION } from "../qqe-momo.ts";

export const CHART_RENDERER_VERSION = "chart-svg-r2";
export const CHART_MANIFEST_VERSION = 1;
export const LEVELS_CALC_VERSION_REF = "lv-1";

export interface ChartRenderManifest {
  manifest_version: typeof CHART_MANIFEST_VERSION;
  renderer_version: string;
  data_source: { provider: string; symbol: string; timeframe: string };
  /** The last instant the picture may know about: the Practice cursor when sealed, else the end of the window. */
  data_cutoff: string;
  calculation_versions: { vwap: string | null; ema: string | null; levels: string | null; qqe: string | null };
  /** The normalized document as rendered (levels resolved to prices, positions from the trade, shield applied). */
  parameters: ChartDocument;
  bars: { count: number; first: string | null; last: string | null; digest: string };
  /** Warm-up provenance (W14): the extra history the indicators were seeded from. Optional fields are filled by the pipeline. */
  warmup: { bars: number; complete: boolean; from?: string | null; to?: string | null; seed_anchor?: string | null; provider?: string; digest?: string };
  /** When canonical levels were resolved, and for which mode. When they were clustered into
   * shelves (Wave 25 F2), the knobs used and every level the budget cut — never silent. */
  levels?: {
    mode: "entry" | "chart_end"; as_of: string;
    clustered?: { threshold_points: number; max_objects: number; cut: Array<{ key: string; label: string; price: number; as: "shelf" | "line" }> };
  } | null;
  /** Indicator state the picture depends on, when a layer computed one. The opening range is
   * recorded with its completeness so a saved chart never reads as final when it was drawn
   * from a developing or gappy window. */
  indicators?: { opening_range: { minutes: 15 | 30; complete: boolean } } | null;
  evidence_refs: RecordRef[];
  sealed: { practice_session_id: string; cursor: string } | null;
  shield: boolean;
}

/** FNV-1a over the bar OHLCV, so a re-render can tell it was given the same data. Not a security hash. */
export function barsDigest(bars: readonly Candle[]): string {
  let h = 0x811c9dc5;
  for (const b of bars) {
    const text = `${b.time}|${b.open}|${b.high}|${b.low}|${b.close}|${b.volume};`;
    for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  }
  return `fnv1a-${h.toString(16).padStart(8, "0")}`;
}

export interface ManifestInput {
  doc: ChartDocument;
  bars: readonly Candle[];
  provider: string;
  warmup: ChartRenderManifest["warmup"];
  levels?: ChartRenderManifest["levels"];
  indicators?: ChartRenderManifest["indicators"];
  evidenceRefs?: RecordRef[];
  sealed?: { practice_session_id: string; cursor: number } | null;
  usedLevels?: boolean;
}

export function buildRenderManifest(input: ManifestInput): ChartRenderManifest {
  const { doc, bars } = input;
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    manifest_version: CHART_MANIFEST_VERSION,
    renderer_version: CHART_RENDERER_VERSION,
    data_source: { provider: input.provider, symbol: doc.symbol, timeframe: doc.timeframe },
    data_cutoff: input.sealed ? iso(input.sealed.cursor) : doc.to,
    calculation_versions: {
      vwap: doc.layers.vwap ? VWAP_CALC_VERSION : null,
      ema: doc.layers.ema?.length ? EMA_SERIES_CALC_VERSION : null,
      levels: input.usedLevels ? LEVELS_CALC_VERSION_REF : null,
      qqe: doc.layers.qqe ? QQE_MOMO_CALC_VERSION : null,
    },
    parameters: doc,
    bars: { count: sorted.length, first: sorted.length ? iso(sorted[0].time) : null, last: sorted.length ? iso(sorted.at(-1)!.time) : null, digest: barsDigest(sorted) },
    warmup: input.warmup,
    levels: input.levels ?? null,
    ...(input.indicators ? { indicators: input.indicators } : {}),
    evidence_refs: input.evidenceRefs ?? [],
    sealed: input.sealed ? { practice_session_id: input.sealed.practice_session_id, cursor: iso(input.sealed.cursor) } : null,
    shield: doc.shield === true,
  };
}
