// Overlay layers of the SVG chart: levels, shelves, positions, annotations. Pure string builders over a shared context.
import { formatPrice } from "../format.ts";
import { specFor } from "../trades.ts";
import type { ChartAnnotationInput, ChartLevelInput, ChartPositionInput, ChartShelfInput, TruthClass } from "./document.ts";
import { esc, fx } from "./geometry.ts";
import { exitBaseline, LABEL_CHAR_PX, placeNameLabels, textBox } from "./layout.ts";
export { positionLabelRects } from "./layout.ts";
import { levelColor } from "./theme.ts";
import type { SvgTheme } from "./theme.ts";
import type { DroppedLabel, OffScaleLevel } from "./telemetry.ts";
import { offScaleSettlement } from "../chart-levels.ts";
import type { LevelRole, OffScaleSettlement } from "../chart-levels.ts";
import { computeSessionIndicators } from "../session-indicators.ts";
import { equityIndexSessionBounds } from "../session.ts";
import { TIMEFRAME_MINUTES } from "../trades.ts";
import type { Candle } from "../trades.ts";

export interface LayerCtx {
  /** The prices at the bottom and top of the scale: what decides whether settlement needs its off-scale arrow. */
  scale?: { low: number; high: number };
  /** Level roles that get a price tag on the axis. Absent: all of them. */
  pillRoles?: readonly LevelRole[];
  t: SvgTheme;
  symbol: string;
  /** Plot rectangle (price pane). Marks are clipped to it. */
  left: number; right: number; top: number; bottom: number;
  /** Width of the price gutter right of the plot. */
  gutter: number;
  y(price: number): number;
  /** X of a UTC instant on the bar axis, clamped to the plot. */
  xAt(ms: number): number;
  /** The render window in epoch ms (document from/to). Time-boxed levels and shelves (Wave 25 F1)
   * clip against it; omitted by direct layer callers, who then get unbounded-window behaviour. */
  winFrom?: number;
  winTo?: number;
  /** Plot rectangles the position zones occupy. Annotations step aside from these (see annotationsLayer). */
  zones?: readonly ZoneRect[];
  /** Wick span of the bar at an instant, or null when there is no such bar (or candles are off). */
  barSpanAt?: (ms: number) => ZoneRect | null;
  /** Fixed label boxes from higher-priority layers (W18): position truth labels when laying out
   * level names; position + level label boxes when laying out annotation plates. A lower-priority
   * item never prints over one of these — it moves, or (annotations only) drops. */
  obstacles?: readonly ZoneRect[];
  bars?: readonly Candle[];
  timeframe?: "1m" | "5m" | "15m";
}

/** An axis-aligned plot rectangle: x range and y range (yTop < yBot, screen coordinates). */
export interface ZoneRect { x0: number; x1: number; yTop: number; yBot: number }

/**
 * The plot rectangles a position's stop and target zones occupy: entry→exit (or the right edge) in x,
 * entry→stop and entry→target in y. Mirrors positionsLayer's own geometry (same x span rule), computed
 * from the scales so annotations can collide against the zones without re-deriving them.
 */
export function positionZoneRects(xAt: (ms: number) => number, y: (p: number) => number, right: number, positions: readonly ChartPositionInput[]): ZoneRect[] {
  const rects: ZoneRect[] = [];
  for (const p of positions) {
    const x0 = xAt(Date.parse(p.entry_at));
    const x1 = Math.max(x0 + 2, p.exit_at ? xAt(Date.parse(p.exit_at)) : right);
    const yE = y(p.entry);
    for (const edge of [p.stop, p.target]) {
      if (edge === undefined) continue;
      const yEdge = y(edge);
      rects.push({ x0, x1, yTop: Math.min(yE, yEdge), yBot: Math.max(yE, yEdge) });
    }
  }
  return rects;
}

const HALO = (t: SvgTheme) => `stroke="${t.bg}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`;
const RANK: Record<LevelRole, number> = { adr: 3, resistance: 2, support: 2, neutral: 1 };

/** Truth classes (docs/35 §5) for position lines: verified draws solid, plan dashed, hypothetical dotted; annotation
 * keeps the item's own dash but draws muted with an agent marker. `null` keeps the layer's own dash. No truth: the
 * layer's own style, unchanged. Level rays no longer take their dash from here — see LEVEL_DASH. */
const TRUTH_DASH: Record<TruthClass, string | null> = { verified: "", plan: "7 4", hypothetical: "2 3", annotation: null };

/** Level rays are dashed, full stop (the owner's grammar, 2026-12-02 refinement): verified and plan alike —
 * the grammar wins over the docs/35 truth dash for levels, and the old role-based dash variation is retired
 * (colour carries role now). Only the hypothetical keeps the dotted truth dash (TRUTH_DASH) plus its HYP tag,
 * so invented levels still stand apart. */
const LEVEL_DASH = "7 4";

/** Whether a time extent [from, to) (epoch ms, either side optional) intersects the render window.
 * An extent that misses the window draws nothing at all — no ray, no badge, no telemetry entry. */
function extentLive(from: number | undefined, to: number | undefined, c: LayerCtx): boolean {
  if (c.winFrom === undefined || c.winTo === undefined) return true;
  return (from === undefined || from < c.winTo) && (to === undefined || to > c.winFrom);
}

/** Pixel span a time-boxed drawing occupies: its extent clipped to the render window. An extent side
 * that reaches the window edge (or is absent) lands on that edge, so an unbounded drawing keeps
 * today's full-width geometry exactly. xAt places an instant at its bar, as positions already do. */
function spanX(c: LayerCtx, from: number | undefined, to: number | undefined): [number, number] {
  const x0 = from !== undefined && (c.winFrom === undefined || from > c.winFrom) ? Math.max(c.left, c.xAt(from)) : c.left;
  const x1 = to !== undefined && (c.winTo === undefined || to < c.winTo) ? Math.min(c.right, c.xAt(to)) : c.right;
  return [x0, x1];
}

/** One light wash for every zone fill (the owner's grammar, 2026-12-02 refinement): shelves and position
 * zones share the same subtle opacity; the hairline edges carry the boundary. */
const ZONE_FILL_OPACITY = "0.1";
const TRUTH_ORDER: TruthClass[] = ["verified", "plan", "hypothetical", "annotation"];

/** Indicator easel layers use the same pure engine as the interactive chart. The per-bar VWAP and
 * its bands are NOT drawn here: they come from computeIndicators (one series, one path) in render.ts.
 * This layer draws the session-level constructs the engine returns for the chart session: weekly and
 * overnight VWAP lines, the value area, the opening range, and the settlement zone. */
export interface IndicatorLayersResult {
  svg: string;
  /** The opening range as drawn, when the layer was requested and a range exists. `complete`
   * false means the picture shows a developing/gappy range, labelled as such in the SVG; the
   * renderer records it in the telemetry and the pipeline in the manifest, never silently. */
  openingRange: { minutes: 15 | 30; complete: boolean } | null;
}

export function indicatorLayers(c: LayerCtx, layers: {
  weekly_vwap?: boolean; overnight_vwap?: boolean; value_area?: boolean;
  opening_range?: 15 | 30; settlement_zone?: boolean; settlement_half_width?: number;
}, resolvedLevels: readonly ChartLevelInput[] = []): IndicatorLayersResult {
  if (!layers.weekly_vwap && !layers.overnight_vwap && !layers.value_area && !layers.opening_range && !layers.settlement_zone) return { svg: "", openingRange: null };
  if (!c.bars?.length || !c.timeframe || (c.symbol !== "MES" && c.symbol !== "MNQ")) return { svg: "", openingRange: null };
  const barMs = TIMEFRAME_MINUTES[c.timeframe] * 60_000;
  const asOf = Math.max(...c.bars.map((bar) => bar.time)) + barMs;
  const result = computeSessionIndicators(c.bars, { symbol: c.symbol, timeframe: c.timeframe, asOf, anchor: "globex", gapPolicy: "available" });
  if (!result) return { svg: "", openingRange: null };
  // Engine points are timestamped at bar close; place each at the bar it describes.
  const line = (name: string, points: readonly { time: number; value: number }[], color: string, width = 1.1, extra = "") => {
    // Warm-up points before the window seed the value but must not draw: xAt clamps them to the
    // left edge, painting a flat segment that never happened in view (docs/42).
    const visible = points.filter((p) => c.winFrom === undefined || p.time - barMs >= c.winFrom);
    const d = visible.map((p, i) => `${i ? "L" : "M"}${fx(c.xAt(p.time - barMs))} ${fx(c.y(p.value))}`).join("");
    return d ? `<path class="${name}" d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${extra}/>` : "";
  };
  const out: string[] = [];
  if (layers.weekly_vwap) {
    // Distinct from session VWAP (solid 1.5 in render.ts): hairline dashed + tiny origin label,
    // so the two waves can never be mistaken for each other (docs/42).
    out.push(line("weekly-vwap", result.weeklyVwap, c.t.vwap, 1, ` stroke-dasharray="6 3" stroke-opacity="0.8"`));
    // Indicator standard (ux/2026-12-25-indicator-standard.md): weekly VWAP is THREE dotted
    // lines - centre plus its +/-1 SD bands, bands lighter. The engine already returns the band
    // values on every weekly point (VwapBandPoint upper1/lower1); until now only the centre
    // was drawn, so the bands were computed and silently dropped.
    out.push(line("weekly-vwap-band", result.weeklyVwap.map((pt) => ({ time: pt.time, value: pt.upper1 })), c.t.vwap, 0.75, ` stroke-dasharray="6 3" stroke-opacity="0.4" data-band="upper1"`));
    out.push(line("weekly-vwap-band", result.weeklyVwap.map((pt) => ({ time: pt.time, value: pt.lower1 })), c.t.vwap, 0.75, ` stroke-dasharray="6 3" stroke-opacity="0.4" data-band="lower1"`));
    const vis = result.weeklyVwap.filter((p) => c.winFrom === undefined || p.time - barMs >= c.winFrom);
    const first = vis[0];
    // Label at the line's origin (left), per grammar — the right edge is where price forms.
    if (first) out.push(`<text class="weekly-vwap-label" x="${fx(c.xAt(first.time - barMs) + 4)}" y="${fx(c.y(first.value) - 3)}" font-size="8" fill="${c.t.vwap}" fill-opacity="0.85" ${HALO(c.t)}>wVWAP${first.partial ? "~" : ""}</text>`);
  }
  // Overnight VWAP stays in the VWAP colour family, dashed: turquoise is reserved for the settlement family.
  if (layers.overnight_vwap) out.push(line("overnight-vwap", result.overnightVwap, c.t.vwap, 1.1, ` stroke-dasharray="4 3" stroke-opacity="0.85"`));
  if (layers.value_area && result.valueArea) {
    const { poc, vah, val } = result.valueArea;
    const bounds = equityIndexSessionBounds(result.sessionDate);
    const x0 = Math.max(c.left, c.xAt(bounds.open));
    const x1 = Math.min(c.right, c.xAt(bounds.close));
    // The owner's grammar (2026-12-05): "vah and val dont need to be a zone" — no wash spans the
    // value area. VAH, POC and VAL draw as level-style rays in role colours (VAH resistance, POC
    // neutral, VAL support) with the usual little right-edge labels.
    const marks: Array<[string, number, LevelRole]> = [["VAH", vah, "resistance"], ["POC", poc, "neutral"], ["VAL", val, "support"]];
    const rays = marks.map(([label, price, role]) => {
      const color = levelColor(c.t, role, label);
      const y = c.y(price);
      return `<line x1="${fx(x0)}" y1="${fx(y)}" x2="${fx(x1)}" y2="${fx(y)}" stroke="${color}" stroke-width="0.75" stroke-dasharray="${LEVEL_DASH}"/><text x="${fx(x1 - 4)}" y="${fx(y - 3)}" text-anchor="end" font-size="8" fill="${color}" fill-opacity="0.75" ${HALO(c.t)}>${label}</text>`;
    });
    out.push(`<g class="value-area">${rays.join("")}</g>`);
  }
  let openingRangeState: IndicatorLayersResult["openingRange"] = null;
  if (layers.opening_range) {
    const range = layers.opening_range === 15 ? result.openingRange.fifteen : result.openingRange.thirty;
    if (range) {
      openingRangeState = { minutes: range.minutes, complete: range.complete };
      out.push(`<g class="opening-range${range.complete ? "" : " incomplete"}"><rect x="${fx(c.xAt(range.from))}" y="${fx(c.y(range.high))}" width="${fx(c.right - c.xAt(range.from))}" height="${fx(Math.abs(c.y(range.low) - c.y(range.high)))}" fill="${c.t.entry}" fill-opacity="${ZONE_FILL_OPACITY}"/><line x1="${fx(c.xAt(range.from))}" y1="${fx(c.y(range.high))}" x2="${fx(c.right)}" y2="${fx(c.y(range.high))}" stroke="${c.t.entry}" stroke-width="0.75"/><line x1="${fx(c.xAt(range.from))}" y1="${fx(c.y(range.low))}" x2="${fx(c.right)}" y2="${fx(c.y(range.low))}" stroke="${c.t.entry}" stroke-width="0.75"/><text x="${fx(c.right - 4)}" y="${fx(c.y(range.high) - 3)}" text-anchor="end" font-size="8" fill="${c.t.entry}">OR${range.minutes}${range.complete ? "" : " (incomplete)"}</text></g>`);
    }
  }
  if (layers.settlement_zone) {
    const pdc = resolvedLevels.find((level) => /^PDC(?:\b|\s)/i.test(level.label));
    const half = layers.settlement_half_width ?? 1;
    if (pdc) out.push(`<g class="settlement-zone"><rect x="${fx(c.left)}" y="${fx(c.y(pdc.price + half))}" width="${fx(c.right - c.left)}" height="${fx(Math.abs(c.y(pdc.price - half) - c.y(pdc.price + half)))}" fill="${c.t.settlement}" fill-opacity="${ZONE_FILL_OPACITY}"/><line x1="${fx(c.left)}" y1="${fx(c.y(pdc.price + half))}" x2="${fx(c.right)}" y2="${fx(c.y(pdc.price + half))}" stroke="${c.t.settlement}" stroke-width="0.75"/><line x1="${fx(c.left)}" y1="${fx(c.y(pdc.price - half))}" x2="${fx(c.right)}" y2="${fx(c.y(pdc.price - half))}" stroke="${c.t.settlement}" stroke-width="0.75"/><text x="${fx(c.right - 4)}" y="${fx(c.y(pdc.price) - 3)}" text-anchor="end" font-size="8" fill="${c.t.settlement}">SETTLE</text></g>`);
  }
  return { svg: out.join(""), openingRange: openingRangeState };
}

export interface MergedLevel { price: number; role: LevelRole; names: string; truth?: TruthClass; from?: number; to?: number; knownAt?: number }

/** One line per tick (equal prices share a label, like chart-levels), highest first. */
export function mergeLevels(levels: readonly ChartLevelInput[], symbol: string): MergedLevel[] {
  const tick = specFor(symbol)?.tickSize ?? 0.25;
  const groups = new Map<number, ChartLevelInput[]>();
  for (const level of levels) {
    const key = Math.round(level.price / tick);
    groups.set(key, [...(groups.get(key) ?? []), level]);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, group]) => {
    const truth = TRUTH_ORDER.find((tc) => group.some((l) => l.truth === tc));
    // The merged ray carries the union of its members' time extents: unbounded on a side when any
    // member is, else the earliest start and latest end (epoch ms, the layer-internal form).
    const from = group.some((l) => l.from === undefined) ? undefined : Math.min(...group.map((l) => Date.parse(l.from!)));
    const to = group.some((l) => l.to === undefined) ? undefined : Math.max(...group.map((l) => Date.parse(l.to!)));
    // Origin is only claimed when every merged member states known_at; the merged names are
    // jointly knowable at the latest of them (docs/42).
    const knownAt = group.every((l) => l.known_at !== undefined) ? Math.max(...group.map((l) => Date.parse(l.known_at!))) : undefined;
    return {
      price: group[0].price,
      role: group.map((l) => l.role).reduce((best, r) => (RANK[r] > RANK[best] ? r : best)),
      names: [...new Set(group.map((l) => l.label))].join(" / "),
      ...(truth ? { truth } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      ...(knownAt !== undefined ? { knownAt } : {}),
    };
  });
}

/** Display name for a merged level: a hypothetical is tagged, an agent annotation carries the marker (docs/35 §5). */
function levelName(l: MergedLevel): string {
  if (l.truth === "hypothetical") return `${l.names} · HYP`;
  if (l.truth === "annotation") return `✎ ${l.names}`;
  return l.names;
}

/** One off-scale badge awaiting its stack slot. Levels and shelves both produce these; render.ts
 * merges them per side into ONE stack ordered by distance from the domain edge (nearest first —
 * a shelf measures from its nearer edge) under the shared 3-per-side cap: distance decides, not
 * class. `draw` paints the badge at a slot (0 = nearest the edge) and returns its svg and its
 * collision box, so annotation plates can step aside from the badges actually placed. */
export interface BadgeCandidate {
  label: string;
  direction: "above" | "below";
  /** Pixels beyond the domain edge; the price scale is linear, so this orders exactly as price distance. */
  distance: number;
  draw: (slot: number) => { svg: string; rect: ZoneRect };
}

function badgeDistance(c: LayerCtx, direction: "above" | "below", price: number): number {
  return direction === "above" ? c.top - c.y(price) : c.y(price) - c.bottom;
}

/** The shared badge drawing: a directional triangle and the label at the plot's left edge. */
function badgeDraw(c: LayerCtx, direction: "above" | "below", shown: string, color: string): BadgeCandidate["draw"] {
  const { t } = c;
  return (slot) => {
    const up = direction === "above";
    const by = up ? c.top + 2 + slot * 15 : c.bottom - 15 - slot * 15;
    const tri = up ? `M${fx(c.left + 8)} ${fx(by + 10)}L${fx(c.left + 13)} ${fx(by + 3)}L${fx(c.left + 18)} ${fx(by + 10)}Z` : `M${fx(c.left + 8)} ${fx(by + 3)}L${fx(c.left + 13)} ${fx(by + 10)}L${fx(c.left + 18)} ${fx(by + 3)}Z`;
    return {
      svg: `<g class="off-scale ${direction}"><path d="${tri}" fill="${color}"/><text x="${fx(c.left + 23)}" y="${fx(by + 10)}" font-size="10" font-weight="600" fill="${color}" ${HALO(t)}>${esc(shown)}</text></g>`,
      rect: { x0: c.left + 8, x1: c.left + 23 + shown.length * 6, yTop: by, yBot: by + 13 },
    };
  };
}

/** Level rays, a name above each ray at the right, and price pills in the gutter. Returns the pills' y for the axis.
 * W18: the name labels are placed as one column (see layout.ts) — mutually stacked, and never over
 * a position truth label (ctx.obstacles). A name with no clear spot is dropped and reported; its
 * ray and price pill still draw. The placed name boxes are returned as labelRects so the
 * annotation layer can resolve against them. The output splits for the paint order: linesSvg
 * carries the rays (lines, painted under the candles); svg carries the names and pills
 * (marks, painted after the candles). Off-scale levels return as badgeCandidates, which
 * render.ts stacks together with the shelf badges (see BadgeCandidate). */
export function levelsLayer(c: LayerCtx, levels: readonly ChartLevelInput[]): { linesSvg: string; svg: string; pillYs: number[]; displaced: number; offScale: OffScaleLevel[]; dropped: DroppedLabel[]; labelRects: ZoneRect[]; badgeCandidates: BadgeCandidate[]; settlement: OffScaleSettlement | null } {
  const { t } = c;
  const merged = mergeLevels(levels, c.symbol);
  // Time-boxed levels whose extent misses the window are not drawn and not badged: they are not
  // off-scale, they are simply not in this window's time (Wave 25 F1).
  const live = merged.filter((l) => extentLive(l.from, l.to, c));
  const visible = live.filter((l) => c.y(l.price) >= c.top && c.y(l.price) <= c.bottom);
  const off = live.filter((l) => !visible.includes(l));
  const offScale: OffScaleLevel[] = off.map((l) => ({ label: l.names, price: l.price, direction: c.y(l.price) < c.top ? "above" : "below" }));
  const dropped: DroppedLabel[] = [];
  // Off-scale levels become badge candidates; render.ts stacks them with the shelf badges in
  // one distance-ordered stack per side under the shared cap (see BadgeCandidate).
  // Settlement gets its own arrow on the price scale (render.ts), outside the badge cap, so a crowded side can
  // never drop it. Hypothetical and annotation levels are not the settlement.
  // Read before merging: a made-up level at the same price must not hide the real one.
  const known = levels.filter((l) => l.truth !== "hypothetical" && l.truth !== "annotation" && extentLive(l.from === undefined ? undefined : Date.parse(l.from), l.to === undefined ? undefined : Date.parse(l.to), c));
  const settlement = c.scale ? offScaleSettlement(known.map((l) => ({ price: l.price, names: l.label })), c.scale.low, c.scale.high) : null;
  const onScaleArrow = (l: MergedLevel) => settlement !== null && !settlement.approximate && l.price === settlement.price && !l.names.includes(" / ");
  const badgeCandidates: BadgeCandidate[] = off.filter((l) => !onScaleArrow(l)).map((l) => {
    const direction = c.y(l.price) < c.top ? "above" as const : "below" as const;
    const color = l.truth === "annotation" ? t.muted : levelColor(t, l.role, l.names);
    const shown = `${levelName(l)} ${formatPrice(l.price, c.symbol)}`;
    return { label: l.names, direction, distance: badgeDistance(c, direction, l.price), draw: badgeDraw(c, direction, shown, color) };
  });
  const labelRects: ZoneRect[] = [];
  // Each level's drawn span: the full plot width, or its time extent clipped to the window.
  const spans = visible.map((l) => spanX(c, l.from, l.to));
  // Name labels: wanted baseline is 4 px above the ray; the box is 8 up / 3 down from the baseline.
  // The name sits at the end of its own ray, so a time-boxed level is labelled where it stops.
  const nameItems = visible.map((l, i) => {
    const x1 = spans[i][1] - 6;
    return { centre: c.y(l.price) - 6.5, height: 11, x0: x1 - levelName(l).length * LABEL_CHAR_PX, x1 };
  });
  const nameCentres = placeNameLabels(nameItems, c.obstacles ?? [], c.top, c.bottom);
  let nameDisplaced = 0;
  visible.forEach((l, i) => {
    const centre = nameCentres[i];
    if (centre === null) { dropped.push({ label: l.names, reason: "overlap" }); return; }
    if (Math.abs(centre - nameItems[i].centre) > 1) nameDisplaced += 1;
    labelRects.push(textBox(nameItems[i].x0, nameItems[i].x1, centre + 2.5));
  });
  const rays: string[] = [];
  const names: string[] = [];
  visible.forEach((l, i) => {
    const y = c.y(l.price);
    const color = l.truth === "annotation" ? t.muted : levelColor(t, l.role, l.names);
    const dashValue = l.truth === "hypothetical" ? TRUTH_DASH.hypothetical : LEVEL_DASH;
    const dash = dashValue ? ` stroke-dasharray="${dashValue}"` : "";
    rays.push(`<line x1="${fx(spans[i][0])}" y1="${fx(y)}" x2="${fx(spans[i][1])}" y2="${fx(y)}" stroke="${color}" stroke-width="0.75"${dash}/>`);
    // Known-at origin: a small hollow dot where the ray becomes knowable, inside the window only.
    if (l.knownAt !== undefined && (c.winFrom === undefined || l.knownAt >= c.winFrom) && (c.winTo === undefined || l.knownAt < c.winTo)) {
      rays.push(`<circle class="level-origin" data-known-at="${new Date(l.knownAt).toISOString()}" cx="${fx(spans[i][0])}" cy="${fx(y)}" r="2.5" fill="none" stroke="${color}" stroke-width="1"/>`);
    }
    if (nameCentres[i] !== null) names.push(`<text x="${fx(spans[i][1] - 6)}" y="${fx(nameCentres[i]! + 2.5)}" text-anchor="end" font-size="8" font-weight="400" fill="${color}" fill-opacity="0.75" ${HALO(t)}>${esc(levelName(l))}</text>`);
  });
  // Pills: keep 15 px apart by pushing down, then clamp back up from the bottom edge. Deterministic.
  // Price tags only for the roles asked for; every level keeps its line and name.
  const tagged = c.pillRoles ? visible.filter((l) => c.pillRoles!.includes(l.role)) : visible;
  const ys = tagged.map((l) => c.y(l.price));
  for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i], ys[i - 1] + 15);
  if (ys.length > 0) ys[ys.length - 1] = Math.min(ys[ys.length - 1], c.bottom + 6);
  for (let i = ys.length - 2; i >= 0; i -= 1) ys[i] = Math.min(ys[i], ys[i + 1] - 15);
  const pills = tagged.map((l, i) => {
    const color = l.truth === "annotation" ? t.muted : levelColor(t, l.role, l.names);
    return `<rect x="${fx(c.right + 2)}" y="${fx(ys[i] - 7)}" width="${fx(c.gutter - 4)}" height="14" rx="3" fill="${color}"/>`
      + `<text x="${fx(c.right + c.gutter / 2)}" y="${fx(ys[i] + 3.5)}" text-anchor="middle" font-size="10" font-weight="700" font-family="${t.mono}" fill="${t.pillText}">${esc(formatPrice(l.price, c.symbol))}</text>`;
  });
  const displaced = ys.filter((yy, i) => Math.abs(yy - c.y(tagged[i].price)) > 1).length + nameDisplaced;
  return {
    linesSvg: rays.length ? `<g class="level-lines" clip-path="url(#mm-plot)">${rays.join("")}</g>` : "",
    svg: rays.length ? `<g class="levels">${names.length ? `<g clip-path="url(#mm-plot)">${names.join("")}</g>` : ""}${pills.join("")}</g>` : "",
    pillYs: ys, displaced, offScale, dropped, labelRects, badgeCandidates, settlement,
  };
}

const fit = (s: string, px: number, charPx: number) => {
  const max = Math.max(4, Math.floor(px / charPx));
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
};

export interface ShelvesLayerResult {
  /** The shelf bands (wash, hairline edges, labels), painted in the wash pass under the candles. */
  washSvg: string;
  /** Off-scale shelf badge candidates; render.ts stacks them with the level badges in one
   * distance-ordered stack per side under the shared cap (see BadgeCandidate). */
  badgeCandidates: BadgeCandidate[];
  /** Shelves wholly outside the price domain, each at its nearer edge's price. */
  offScale: OffScaleLevel[];
  dropped: DroppedLabel[];
}

/** Translucent horizontal bands with a label and their constituent levels. A shelf with a time
 * extent (Wave 25 F1) fills only its span of the window — the MOC pattern: the zone exists for its
 * hours and does not extend right. Fill, hairline edges and label all follow the same span.
 *
 * A shelf wholly outside the price domain (render.ts stretches toward it only within the W15-A
 * cap) used to draw nothing at all — unlike a level, which keeps its off-scale badge — so a
 * clustered shelf beyond the action vanished silently, members and all. It now badges at the
 * plot edge exactly as levels do: arrow + label + price, the price being the shelf's nearer
 * edge. The badge is a candidate: render.ts stacks it with the level badges in one
 * distance-ordered stack per side under the same 3-per-side cap, and overflow is dropped by
 * name in the telemetry, never silently. */
export function shelvesLayer(c: LayerCtx, shelves: readonly ChartShelfInput[]): ShelvesLayerResult {
  const { t } = c;
  const bands: string[] = [];
  const badgeCandidates: BadgeCandidate[] = [];
  const offScale: OffScaleLevel[] = [];
  const dropped: DroppedLabel[] = [];
  for (const s of shelves) {
    const from = s.from !== undefined ? Date.parse(s.from) : undefined;
    const to = s.to !== undefined ? Date.parse(s.to) : undefined;
    if (!extentLive(from, to, c)) continue;
    // Wholly outside the domain: the shelf's nearer edge sits at or past the plot edge.
    const direction = c.y(s.low) <= c.top ? "above" as const : c.y(s.high) >= c.bottom ? "below" as const : null;
    if (direction !== null) {
      const price = direction === "above" ? s.low : s.high;
      offScale.push({ label: s.label, price, direction });
      const shown = `${s.label} ${formatPrice(price, c.symbol)}`;
      badgeCandidates.push({ label: s.label, direction, distance: badgeDistance(c, direction, price), draw: badgeDraw(c, direction, shown, t.shelf) });
      continue;
    }
    const [x0, x1] = spanX(c, from, to);
    if (x1 - x0 <= 0) continue;
    const width = x1 - x0 - 12;
    const y1 = Math.max(c.top, c.y(s.high));
    const y2 = Math.min(c.bottom, c.y(s.low));
    if (y2 <= y1) continue;
    const tall = y2 - y1 >= 36;
    const roomy = y2 - y1 >= 16;
    const list = s.constituents.join(" · ");
    const head = `${s.label}${list && !tall ? `  ·  ${list}` : ""}`;
    const labelY = roomy ? y1 + 13 : y1 - 4;
    bands.push(
      `<g class="shelf"><title>${esc(`${s.label}: ${s.constituents.join(", ")}`)}</title>`
      + `<rect x="${fx(x0)}" y="${fx(y1)}" width="${fx(x1 - x0)}" height="${fx(y2 - y1)}" fill="${t.shelf}" fill-opacity="${ZONE_FILL_OPACITY}"/>`
      + `<line x1="${fx(x0)}" y1="${fx(y1)}" x2="${fx(x1)}" y2="${fx(y1)}" stroke="${t.shelf}" stroke-width="0.75" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<line x1="${fx(x0)}" y1="${fx(y2)}" x2="${fx(x1)}" y2="${fx(y2)}" stroke="${t.shelf}" stroke-width="0.75" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<text x="${fx(x0 + 6)}" y="${fx(labelY)}" font-size="10" font-weight="600" fill="${t.shelf}" ${HALO(t)}>${esc(fit(head, width, 6))}</text>`
      + (tall && list ? `<text x="${fx(x0 + 6)}" y="${fx(y1 + 26)}" font-size="9.5" fill="${t.muted}" ${HALO(t)}>${esc(fit(list, width, 5.4))}</text>` : "")
      + `</g>`,
    );
  }
  return {
    washSvg: bands.length ? `<g class="shelves" clip-path="url(#mm-plot)">${bands.join("")}</g>` : "",
    badgeCandidates,
    offScale, dropped,
  };
}

/** The position zone washes alone (the stop and target fills), painted in the wash pass under the
 * candles (the owner's grammar, 2026-12-05: "the candles should be on top"). positionsLayer draws
 * the rest of the position — the edge lines, the stop path, markers and labels — in the marks pass
 * after the candles. The geometry mirrors positionsLayer's zone() exactly (same span rules). */
export function positionZonesLayer(c: LayerCtx, positions: readonly ChartPositionInput[]): string {
  const { t } = c;
  const out = positions.flatMap((p) => {
    const x0 = c.xAt(Date.parse(p.entry_at));
    const x1 = p.exit_at ? c.xAt(Date.parse(p.exit_at)) : c.right;
    const w = Math.max(2, x1 - x0);
    const yE = c.y(p.entry);
    const rect = (target: number, color: string) => {
      const y = c.y(target);
      return `<rect x="${fx(x0)}" y="${fx(Math.min(y, yE))}" width="${fx(w)}" height="${fx(Math.abs(y - yE))}" fill="${color}" fill-opacity="${ZONE_FILL_OPACITY}"/>`;
    };
    return [
      ...(p.stop !== undefined ? [rect(p.stop, t.risk)] : []),
      ...(p.target !== undefined ? [rect(p.target, t.reward)] : []),
    ];
  });
  return out.length ? `<g class="position-zones">${out.join("")}</g>` : "";
}

/** The stop and target edge lines, the entry line, the exit marker and short labels. (The zone
 * fills paint in the wash pass under the candles — see positionZonesLayer.)
 * With grammar (docs/15 §3): the stepped stop path (initial stop, then each stated move) and partial exit fills.
 * Truth (docs/35 §5) restyles the lines: verified solid, plan dashed, hypothetical dotted and tagged, annotation muted. */
export function positionsLayer(c: LayerCtx, positions: readonly ChartPositionInput[]): string {
  const { t } = c;
  const label = (x: number, y: number, s: string, color: string, anchor = "end") =>
    `<text x="${fx(x)}" y="${fx(y)}" text-anchor="${anchor}" font-size="8" font-weight="400" fill="${color}" fill-opacity="0.75" ${HALO(t)}>${esc(s)}</text>`;
  const out = positions.map((p) => {
    const x0 = c.xAt(Date.parse(p.entry_at));
    const x1 = p.exit_at ? c.xAt(Date.parse(p.exit_at)) : c.right;
    const w = Math.max(2, x1 - x0);
    const yE = c.y(p.entry);
    const parts: string[] = [];
    // Without a truth class the kind dashes stand (risk 5 3, reward 9 3, entry solid); a truth class overrides them.
    const lineDash = (kind: "risk" | "reward" | "entry"): string => {
      const own = kind === "risk" ? "5 3" : kind === "reward" ? "9 3" : "";
      if (!p.truth) return own;
      return TRUTH_DASH[p.truth] ?? own;
    };
    const dashAttr = (kind: "risk" | "reward" | "entry") => (lineDash(kind) ? ` stroke-dasharray="${lineDash(kind)}"` : "");
    const entryColor = p.truth === "annotation" ? t.muted : t.entry;
    const rightBoxes: ZoneRect[] = [];
    const zone = (target: number, color: string, kind: "risk" | "reward") => {
      const y = c.y(target);
      const below = y > yE;
      const name = kind === "risk" ? "STOP" : "TARGET";
      const text = `${name} ${formatPrice(target, c.symbol)}`;
      rightBoxes.push(textBox(x0 + w - 4 - text.length * LABEL_CHAR_PX, x0 + w - 4, below ? y + 11 : y - 4));
      parts.push(
        `<line x1="${fx(x0)}" y1="${fx(y)}" x2="${fx(x0 + w)}" y2="${fx(y)}" stroke="${color}" stroke-width="0.75"${dashAttr(kind)}/>`
        + label(x0 + w - 4, below ? y + 11 : y - 4, text, color),
      );
    };
    if (p.stop !== undefined) zone(p.stop, t.risk, "risk");
    if (p.target !== undefined) zone(p.target, t.reward, "reward");
    // The stepped stop path: the initial stop runs to the first move, a riser joins each move, a dot marks it (buildMarks grammar).
    if (p.stop_moves?.length) {
      const segs: string[] = [];
      const endX = p.exit_at ? x1 : c.right;
      let prevPrice = p.stop;
      let prevX = x0;
      for (const m of p.stop_moves) {
        const mx = c.xAt(Date.parse(m.at));
        if (prevPrice !== undefined && mx > prevX) segs.push(`<line x1="${fx(prevX)}" y1="${fx(c.y(prevPrice))}" x2="${fx(mx)}" y2="${fx(c.y(prevPrice))}" stroke="${t.risk}" stroke-width="1.5"${dashAttr("risk")}/>`);
        if (prevPrice !== undefined && prevPrice !== m.price) segs.push(`<line x1="${fx(mx)}" y1="${fx(c.y(prevPrice))}" x2="${fx(mx)}" y2="${fx(c.y(m.price))}" stroke="${t.risk}" stroke-width="1.5"${dashAttr("risk")}/>`);
        segs.push(`<circle class="stop-move" cx="${fx(mx)}" cy="${fx(c.y(m.price))}" r="3" fill="${t.risk}" stroke="${t.bg}" stroke-width="1.25"/>`);
        prevPrice = m.price;
        prevX = mx;
      }
      if (prevPrice !== undefined && endX > prevX) {
        segs.push(`<line x1="${fx(prevX)}" y1="${fx(c.y(prevPrice))}" x2="${fx(endX)}" y2="${fx(c.y(prevPrice))}" stroke="${t.risk}" stroke-width="1.5"${dashAttr("risk")}/>`);
        segs.push(label(endX - 4, c.y(prevPrice) - 4, formatPrice(prevPrice, c.symbol), t.risk));
        rightBoxes.push(textBox(endX - 4 - formatPrice(prevPrice, c.symbol).length * LABEL_CHAR_PX, endX - 4, c.y(prevPrice) - 4));
      }
      parts.push(`<g class="stop-path">${segs.join("")}</g>`);
    }
    const up = p.side === "long";
    const sideText = `${p.truth === "annotation" ? "✎ " : ""}${up ? "LONG" : "SHORT"} ${formatPrice(p.entry, c.symbol)}${p.truth === "hypothetical" ? " · HYP" : ""}`;
    parts.push(
      `<line x1="${fx(x0)}" y1="${fx(yE)}" x2="${fx(x0 + w)}" y2="${fx(yE)}" stroke="${entryColor}" stroke-width="1.5"${dashAttr("entry")}/>`
      + `<path d="${up ? `M${fx(x0)} ${fx(yE - 6)}L${fx(x0 + 5)} ${fx(yE + 3)}L${fx(x0 - 5)} ${fx(yE + 3)}Z` : `M${fx(x0)} ${fx(yE + 6)}L${fx(x0 + 5)} ${fx(yE - 3)}L${fx(x0 - 5)} ${fx(yE - 3)}Z`}" fill="${entryColor}" stroke="${t.bg}" stroke-width="1"/>`
      + label(x0 + 8, yE - 5, sideText, t.text, "start"),
    );
    // Partial exits: a small filled diamond at each fill, labelled with its price (and size, unless Shield stripped it).
    for (const part of p.partial_exits ?? []) {
      const px = c.xAt(Date.parse(part.at));
      const py = c.y(part.price);
      const text = `PART ${formatPrice(part.price, c.symbol)}${part.qty ? ` ×${part.qty}` : ""}`;
      parts.push(`<g class="partial-exit"><path d="M${fx(px)} ${fx(py - 4.5)}L${fx(px + 4.5)} ${fx(py)}L${fx(px)} ${fx(py + 4.5)}L${fx(px - 4.5)} ${fx(py)}Z" fill="${entryColor}" fill-opacity="0.85" stroke="${t.bg}" stroke-width="1"/>${label(px - 8, py + 3, text, t.text)}</g>`);
    }
    if (p.exit !== undefined) {
      const yX = c.y(p.exit);
      const text = `EXIT ${formatPrice(p.exit, c.symbol)}`;
      parts.push(
        `<path d="M${fx(x1)} ${fx(yX - 6)}L${fx(x1 + 6)} ${fx(yX)}L${fx(x1)} ${fx(yX + 6)}L${fx(x1 - 6)} ${fx(yX)}Z" fill="${t.bg}" stroke="${entryColor}" stroke-width="1.75"/>`
        + label(x1 - 10, exitBaseline(x1 - 10, yX + 3, text, rightBoxes), text, t.text),
      );
    }
    return `<g class="position">${parts.join("")}</g>`;
  });
  return out.length ? `<g class="positions" clip-path="url(#mm-plot)">${out.join("")}</g>` : "";
}

const NOTE_CHAR_PX = 5.4; // per-character advance at the 9 px note font, matching the fit() estimates
const PLATE_PAD_X = 3;
const PLATE_H = 15;
const PLATE_BASELINE = 10.5; // text baseline below the plate's top edge
const NOTE_GAP = 8; // clear space between the anchor dot and the plate

/** A dot at (time, price) with a short note beside it. A note priced outside the scale does not vanish: it becomes an
 * edge marker at its own x (the framing hint, parity with off-scale level badges) and is reported in the telemetry.
 * Truth (docs/35 §5): an annotation-class note is muted with the agent marker; a hypothetical is tagged and hollow.
 * The note text always rides on an opaque plate (chart background), so it stays legible over candles and the
 * flat zone fills. The default plate sits just above the anchor; when that spot collides — the anchor inside a position
 * zone, or the plate over a zone or the anchor bar's own wick span — the plate steps to the first clear spot in a
 * fixed candidate order (below, further each way, then the anchor's other side) and a leader line ties it back.
 * Purely positional: the same document always lays out the same way.
 * W18: a candidate spot must also clear the fixed label boxes of higher-priority layers
 * (ctx.obstacles: position truth labels, level names and badges) and every plate already
 * placed; the search then widens a plate-height at a time. A note with no clear spot is
 * dropped whole — dot and plate — and reported, rather than clamped back over the chart. */
export function annotationsLayer(c: LayerCtx, notes: readonly ChartAnnotationInput[]): { svg: string; offScale: OffScaleLevel[]; dropped: DroppedLabel[] } {
  const { t } = c;
  const out: string[] = [];
  const offScale: OffScaleLevel[] = [];
  const dropped: DroppedLabel[] = [];
  const placedPlates: ZoneRect[] = [];
  for (const n of notes) {
    const atMs = Date.parse(n.at);
    const x = c.xAt(atMs);
    const y = c.y(n.price);
    const color = n.truth === "annotation" ? t.muted : t.text;
    const text = n.truth === "annotation" ? `✎ ${n.text}` : n.truth === "hypothetical" ? `HYP · ${n.text}` : n.text;
    if (y >= c.top && y <= c.bottom) {
      const dot = n.truth === "hypothetical"
        ? `<circle cx="${fx(x)}" cy="${fx(y)}" r="3.5" fill="${t.bg}" stroke="${color}" stroke-width="1.5"/>`
        : `<circle cx="${fx(x)}" cy="${fx(y)}" r="3.5" fill="${color}" stroke="${t.bg}" stroke-width="1.5"/>`;
      const plateW = text.length * NOTE_CHAR_PX + PLATE_PAD_X * 2;
      const flip = x > c.right - 150;
      const clampPx = (v: number) => Math.min(Math.max(v, c.left), Math.max(c.left, c.right - plateW));
      const pxNear = clampPx(flip ? x - 7 - plateW : x + 7);
      const pxFar = clampPx(flip ? x + 7 : x - 7 - plateW);
      const zones = c.zones ?? [];
      const fixed = c.obstacles ?? [];
      const span = c.barSpanAt?.(atMs) ?? null;
      const overlaps = (px: number, top: number, o: ZoneRect) => px < o.x1 && px + plateW > o.x0 && top < o.yBot && top + PLATE_H > o.yTop;
      const hitsZone = (px: number, top: number) => zones.some((o) => overlaps(px, top, o));
      const hitsFixed = (px: number, top: number) => fixed.some((o) => overlaps(px, top, o)) || placedPlates.some((o) => overlaps(px, top, o));
      // Fixed candidate order: above, below, a plate-height further each way, then the same above/below on the
      // anchor's other side. Near spots (beside the anchor) must also clear the anchor bar's own wick span;
      // far spots only the zones — the opaque plate may cover other candles, that is what it is for. The
      // flip-side spots are what save a note anchored on a zone boundary (a short's entry, zones both ways).
      // W18 widens the search a plate-height at a time on both sides before giving up.
      const above = y - NOTE_GAP - PLATE_H;
      const below = y + NOTE_GAP;
      const tries: Array<{ px: number; top: number; near: boolean }> = [
        { px: pxNear, top: above, near: true },
        { px: pxNear, top: below, near: true },
        { px: pxNear, top: above - PLATE_H - 4, near: false },
        { px: pxNear, top: below + PLATE_H + 4, near: false },
        { px: pxFar, top: above, near: false },
        { px: pxFar, top: below, near: false },
      ];
      for (let k = 2; k <= 4; k += 1) {
        const dy = k * (PLATE_H + 4);
        tries.push(
          { px: pxNear, top: above - dy, near: false },
          { px: pxNear, top: below + dy, near: false },
          { px: pxFar, top: above - dy, near: false },
          { px: pxFar, top: below + dy, near: false },
        );
      }
      let pick: { px: number; top: number } | null = null;
      let offset = false;
      for (const [i, cand] of tries.entries()) {
        if (cand.top < c.top || cand.top + PLATE_H > c.bottom) continue;
        const blocked = hitsZone(cand.px, cand.top) || hitsFixed(cand.px, cand.top) || (cand.near && span !== null && overlaps(cand.px, cand.top, span));
        if (!blocked) { pick = cand; offset = i > 0; break; }
      }
      // Second pass without the zones: the washes are background, and the opaque plate covering
      // one is the renderer's long-standing answer for an anchor deep inside a zone. Fixed
      // label boxes and placed plates still block — text never covers text.
      if (!pick) {
        for (const [i, cand] of tries.entries()) {
          if (cand.top < c.top || cand.top + PLATE_H > c.bottom) continue;
          const blocked = hitsFixed(cand.px, cand.top) || (cand.near && span !== null && overlaps(cand.px, cand.top, span));
          if (!blocked) { pick = cand; offset = i > 0; break; }
        }
      }
      if (!pick) { dropped.push({ label: n.text, reason: "overlap" }); continue; }
      const { px, top } = pick;
      placedPlates.push({ x0: px, x1: px + plateW, yTop: top, yBot: top + PLATE_H });
      const leader = offset
        ? `<line class="note-leader" x1="${fx(x)}" y1="${fx(y)}" x2="${fx(Math.min(Math.max(x, px), px + plateW))}" y2="${fx(top < y ? top + PLATE_H : top)}" stroke="${color}" stroke-width="1" stroke-opacity="0.55"/>`
        : "";
      out.push(`<g class="note">${leader}`
        + `<rect class="note-plate" x="${fx(px)}" y="${fx(top)}" width="${fx(plateW)}" height="${PLATE_H}" rx="3" fill="${t.bg}" fill-opacity="0.92" stroke="${color}" stroke-opacity="0.3"/>`
        + `<text x="${fx(px + PLATE_PAD_X)}" y="${fx(top + PLATE_BASELINE)}" font-size="9" fill="${color}">${esc(text)}</text>${dot}</g>`);
      continue;
    }
    const above = y < c.top;
    offScale.push({ label: n.text, price: n.price, direction: above ? "above" : "below" });
    const by = above ? c.top + 2 : c.bottom - 13;
    const tri = above
      ? `M${fx(x - 5)} ${fx(by + 10)}L${fx(x)} ${fx(by + 3)}L${fx(x + 5)} ${fx(by + 10)}Z`
      : `M${fx(x - 5)} ${fx(by + 3)}L${fx(x)} ${fx(by + 10)}L${fx(x + 5)} ${fx(by + 3)}Z`;
    const shown = fit(`${text} ${formatPrice(n.price, c.symbol)}`, c.right - x - 12, 6);
    out.push(`<g class="off-scale-note ${above ? "above" : "below"}"><path d="${tri}" fill="${color}"/><text x="${fx(x + 8)}" y="${fx(by + 10)}" font-size="10" font-weight="600" fill="${color}" ${HALO(t)}>${esc(shown)}</text></g>`);
  }
  return { svg: out.length ? `<g class="annotations" clip-path="url(#mm-plot)">${out.join("")}</g>` : "", offScale, dropped };
}
