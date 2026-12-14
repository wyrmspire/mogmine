// Layout telemetry for the agent's "eyes" (docs/32 §7b): what the renderer measured about its own picture. Numbers are
// deterministic functions of the render; an intentionally dropped low-priority label is reported, not an error.
export const FRAMING_TARGETS = { executionPxPerCandle: 4, denseMinPxPerCandle: 2.5, coreShareMin: 0.5 } as const;

export interface DroppedLabel { label: string; reason: "overlap" | "under_level_pill" | "off_scale" | "badge_cap" }
export interface OffScaleLevel { label: string; price: number; direction: "above" | "below" }

/** Filled in by the renderer while it draws. */
export interface RenderReport {
  bars: number;
  pxPerCandle: number;
  /** Price span of the bars alone, and of the whole scale after padding and marks. */
  coreLow: number; coreHigh: number; scaleLow: number; scaleHigh: number;
  collisions: number;
  dropped: DroppedLabel[];
  offScale: OffScaleLevel[];
  /** Annotations priced outside the scale: drawn as edge markers, reported here like off-scale levels. */
  offScaleNotes: OffScaleLevel[];
  /** The opening range as drawn, when the layer was requested and a range exists. `complete`
   * false means the picture's range is developing or gappy and is labelled "(incomplete)". */
  openingRange: { minutes: 15 | 30; complete: boolean } | null;
  /** The price plot in px, set on every render, so an overlay shares the picture's own scale (docs/42 drag handles). */
  plot?: { left: number; right: number; top: number; bottom: number; firstX: number; step: number; lastBarX: number };
}

export function emptyReport(): RenderReport {
  return { bars: 0, pxPerCandle: 0, coreLow: 0, coreHigh: 0, scaleLow: 0, scaleHigh: 0, collisions: 0, dropped: [], offScale: [], offScaleNotes: [], openingRange: null };
}

export interface ChartTelemetry {
  bars: number;
  px_per_candle: number;
  price_range: { core_low: number; core_high: number; scale_low: number; scale_high: number; core_share: number };
  collisions: number;
  dropped_labels: DroppedLabel[];
  off_scale_levels: OffScaleLevel[];
  off_scale_annotations: OffScaleLevel[];
  /** The opening range as drawn (null when the layer was off or no range exists). */
  opening_range: { minutes: 15 | 30; complete: boolean } | null;
  /** Framing problems the agent can fix with one correction (shorter window, wider chart, fewer marks). */
  warnings: Array<{ code: "dense" | "compressed" | "no_bars"; message: string }>;
}

export function buildTelemetry(r: RenderReport): ChartTelemetry {
  const span = r.scaleHigh - r.scaleLow;
  const share = span > 0 ? (r.coreHigh - r.coreLow) / span : 0;
  const warnings: ChartTelemetry["warnings"] = [];
  if (r.bars === 0) warnings.push({ code: "no_bars", message: "There are no bars to draw." });
  else {
    if (r.pxPerCandle < FRAMING_TARGETS.denseMinPxPerCandle) warnings.push({ code: "dense", message: `Only ${r.pxPerCandle.toFixed(1)} px per candle (below ${FRAMING_TARGETS.denseMinPxPerCandle}). Use a shorter window, a coarser timeframe or a wider chart.` });
    if (share < FRAMING_TARGETS.coreShareMin) warnings.push({ code: "compressed", message: `Price action fills only ${Math.round(share * 100)}% of the vertical range (target ${FRAMING_TARGETS.coreShareMin * 100}%). A far mark stretches the scale; drop it or chart it separately.` });
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    bars: r.bars, px_per_candle: round(r.pxPerCandle),
    price_range: { core_low: r.coreLow, core_high: r.coreHigh, scale_low: round(r.scaleLow), scale_high: round(r.scaleHigh), core_share: round(share) },
    collisions: r.collisions, dropped_labels: r.dropped, off_scale_levels: r.offScale, off_scale_annotations: r.offScaleNotes,
    opening_range: r.openingRange, warnings,
  };
}
