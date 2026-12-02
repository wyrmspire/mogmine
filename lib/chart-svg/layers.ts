// Overlay layers of the SVG chart: levels, shelves, positions, annotations. Pure string builders over a shared context.
import { formatPrice } from "../format.ts";
import { specFor } from "../trades.ts";
import type { ChartAnnotationInput, ChartLevelInput, ChartPositionInput, ChartShelfInput, TruthClass } from "./document.ts";
import { esc, fx } from "./geometry.ts";
import { levelColor } from "./theme.ts";
import type { SvgTheme } from "./theme.ts";
import type { DroppedLabel, OffScaleLevel } from "./telemetry.ts";
import type { LevelRole } from "../chart-levels.ts";

export interface LayerCtx {
  t: SvgTheme;
  symbol: string;
  /** Plot rectangle (price pane). Marks are clipped to it. */
  left: number; right: number; top: number; bottom: number;
  /** Width of the price gutter right of the plot. */
  gutter: number;
  y(price: number): number;
  /** X of a UTC instant on the bar axis, clamped to the plot. */
  xAt(ms: number): number;
  /** Plot rectangles the position zones occupy. Annotations step aside from these (see annotationsLayer). */
  zones?: readonly ZoneRect[];
  /** Wick span of the bar at an instant, or null when there is no such bar (or candles are off). */
  barSpanAt?: (ms: number) => ZoneRect | null;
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

/** One light wash for every zone fill (the owner's grammar, 2026-12-02 refinement): shelves and position
 * zones share the same subtle opacity; the hairline edges carry the boundary. */
const ZONE_FILL_OPACITY = "0.1";
const TRUTH_ORDER: TruthClass[] = ["verified", "plan", "hypothetical", "annotation"];

export interface MergedLevel { price: number; role: LevelRole; names: string; truth?: TruthClass }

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
    return {
      price: group[0].price,
      role: group.map((l) => l.role).reduce((best, r) => (RANK[r] > RANK[best] ? r : best)),
      names: [...new Set(group.map((l) => l.label))].join(" / "),
      ...(truth ? { truth } : {}),
    };
  });
}

/** Display name for a merged level: a hypothetical is tagged, an agent annotation carries the marker (docs/35 §5). */
function levelName(l: MergedLevel): string {
  if (l.truth === "hypothetical") return `${l.names} · HYP`;
  if (l.truth === "annotation") return `✎ ${l.names}`;
  return l.names;
}

/** Level rays, a name above each ray at the right, and price pills in the gutter. Returns the pills' y for the axis. */
export function levelsLayer(c: LayerCtx, levels: readonly ChartLevelInput[]): { svg: string; pillYs: number[]; displaced: number; offScale: OffScaleLevel[]; dropped: DroppedLabel[] } {
  const { t } = c;
  const merged = mergeLevels(levels, c.symbol);
  const visible = merged.filter((l) => c.y(l.price) >= c.top && c.y(l.price) <= c.bottom);
  const offScale: OffScaleLevel[] = merged.filter((l) => !visible.includes(l)).map((l) => ({ label: l.names, price: l.price, direction: c.y(l.price) < c.top ? "above" : "below" }));
  const dropped: DroppedLabel[] = [];
  // Off-scale levels become directional badges at the plot edge (at most 3 per side); the rest are dropped with a reason.
  const badges: string[] = [];
  (["above", "below"] as const).forEach((dir) => {
    offScale.filter((o) => o.direction === dir).forEach((o, i) => {
      if (i >= 3) { dropped.push({ label: o.label, reason: "badge_cap" }); return; }
      const up = dir === "above";
      const by = up ? c.top + 2 + i * 15 : c.bottom - 15 - i * 15;
      const found = merged.find((m) => m.names === o.label);
      const color = found?.truth === "annotation" ? t.muted : found ? levelColor(t, found.role, found.names) : t.levels.neutral;
      const tri = up ? `M${fx(c.left + 8)} ${fx(by + 10)}L${fx(c.left + 13)} ${fx(by + 3)}L${fx(c.left + 18)} ${fx(by + 10)}Z` : `M${fx(c.left + 8)} ${fx(by + 3)}L${fx(c.left + 13)} ${fx(by + 10)}L${fx(c.left + 18)} ${fx(by + 3)}Z`;
      badges.push(`<g class="off-scale ${dir}"><path d="${tri}" fill="${color}"/><text x="${fx(c.left + 23)}" y="${fx(by + 10)}" font-size="10" font-weight="600" fill="${color}" ${HALO(t)}>${esc(`${found ? levelName(found) : o.label} ${formatPrice(o.price, c.symbol)}`)}</text></g>`);
    });
  });
  const lines = visible.map((l) => {
    const y = c.y(l.price);
    const color = l.truth === "annotation" ? t.muted : levelColor(t, l.role, l.names);
    const dashValue = l.truth === "hypothetical" ? TRUTH_DASH.hypothetical : LEVEL_DASH;
    const dash = dashValue ? ` stroke-dasharray="${dashValue}"` : "";
    return `<line x1="${fx(c.left)}" y1="${fx(y)}" x2="${fx(c.right)}" y2="${fx(y)}" stroke="${color}" stroke-width="0.75"${dash}/>`
      + `<text x="${fx(c.right - 6)}" y="${fx(y - 4)}" text-anchor="end" font-size="8" font-weight="400" fill="${color}" fill-opacity="0.75" ${HALO(t)}>${esc(levelName(l))}</text>`;
  });
  // Pills: keep 15 px apart by pushing down, then clamp back up from the bottom edge. Deterministic.
  const ys = visible.map((l) => c.y(l.price));
  for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i], ys[i - 1] + 15);
  if (ys.length > 0) ys[ys.length - 1] = Math.min(ys[ys.length - 1], c.bottom + 6);
  for (let i = ys.length - 2; i >= 0; i -= 1) ys[i] = Math.min(ys[i], ys[i + 1] - 15);
  const pills = visible.map((l, i) => {
    const color = l.truth === "annotation" ? t.muted : levelColor(t, l.role, l.names);
    return `<rect x="${fx(c.right + 2)}" y="${fx(ys[i] - 7)}" width="${fx(c.gutter - 4)}" height="14" rx="3" fill="${color}"/>`
      + `<text x="${fx(c.right + c.gutter / 2)}" y="${fx(ys[i] + 3.5)}" text-anchor="middle" font-size="10" font-weight="700" font-family="${t.mono}" fill="${t.pillText}">${esc(formatPrice(l.price, c.symbol))}</text>`;
  });
  const displaced = ys.filter((yy, i) => Math.abs(yy - c.y(visible[i].price)) > 1).length;
  const body = lines.join("");
  return {
    svg: lines.length || badges.length ? `<g class="levels"><g clip-path="url(#mm-plot)">${body}</g>${pills.join("")}${badges.join("")}</g>` : "",
    pillYs: ys, displaced, offScale, dropped,
  };
}

const fit = (s: string, px: number, charPx: number) => {
  const max = Math.max(4, Math.floor(px / charPx));
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
};

/** Translucent horizontal bands with a label and their constituent levels. */
export function shelvesLayer(c: LayerCtx, shelves: readonly ChartShelfInput[]): string {
  const { t } = c;
  const width = c.right - c.left - 12;
  const out = shelves.flatMap((s) => {
    const y1 = Math.max(c.top, c.y(s.high));
    const y2 = Math.min(c.bottom, c.y(s.low));
    if (y2 <= y1) return [];
    const tall = y2 - y1 >= 36;
    const roomy = y2 - y1 >= 16;
    const list = s.constituents.join(" · ");
    const head = `${s.label}${list && !tall ? `  ·  ${list}` : ""}`;
    const labelY = roomy ? y1 + 13 : y1 - 4;
    return [
      `<g class="shelf"><title>${esc(`${s.label}: ${s.constituents.join(", ")}`)}</title>`
      + `<rect x="${fx(c.left)}" y="${fx(y1)}" width="${fx(c.right - c.left)}" height="${fx(y2 - y1)}" fill="${t.shelf}" fill-opacity="${ZONE_FILL_OPACITY}"/>`
      + `<line x1="${fx(c.left)}" y1="${fx(y1)}" x2="${fx(c.right)}" y2="${fx(y1)}" stroke="${t.shelf}" stroke-width="0.75" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<line x1="${fx(c.left)}" y1="${fx(y2)}" x2="${fx(c.right)}" y2="${fx(y2)}" stroke="${t.shelf}" stroke-width="0.75" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<text x="${fx(c.left + 6)}" y="${fx(labelY)}" font-size="10" font-weight="600" fill="${t.shelf}" ${HALO(t)}>${esc(fit(head, width, 6))}</text>`
      + (tall && list ? `<text x="${fx(c.left + 6)}" y="${fx(y1 + 26)}" font-size="9.5" fill="${t.muted}" ${HALO(t)}>${esc(fit(list, width, 5.4))}</text>` : "")
      + `</g>`,
    ];
  });
  return out.length ? `<g class="shelves" clip-path="url(#mm-plot)">${out.join("")}</g>` : "";
}

/** The faint stop and target zones with edge lines, the entry line, the exit marker and short labels.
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
    const zone = (target: number, color: string, kind: "risk" | "reward") => {
      const y = c.y(target);
      const top = Math.min(y, yE);
      const h = Math.abs(y - yE);
      const below = y > yE;
      const name = kind === "risk" ? "STOP" : "TARGET";
      parts.push(
        `<rect x="${fx(x0)}" y="${fx(top)}" width="${fx(w)}" height="${fx(h)}" fill="${color}" fill-opacity="${ZONE_FILL_OPACITY}"/>`
        + `<line x1="${fx(x0)}" y1="${fx(y)}" x2="${fx(x0 + w)}" y2="${fx(y)}" stroke="${color}" stroke-width="0.75"${dashAttr(kind)}/>`
        + label(x0 + w - 4, below ? y + 11 : y - 4, `${name} ${formatPrice(target, c.symbol)}`, color),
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
      parts.push(
        `<path d="M${fx(x1)} ${fx(yX - 6)}L${fx(x1 + 6)} ${fx(yX)}L${fx(x1)} ${fx(yX + 6)}L${fx(x1 - 6)} ${fx(yX)}Z" fill="${t.bg}" stroke="${entryColor}" stroke-width="1.75"/>`
        + label(x1 - 10, yX + 3, `EXIT ${formatPrice(p.exit, c.symbol)}`, t.text),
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
 * Purely positional: the same document always lays out the same way. */
export function annotationsLayer(c: LayerCtx, notes: readonly ChartAnnotationInput[]): { svg: string; offScale: OffScaleLevel[] } {
  const { t } = c;
  const out: string[] = [];
  const offScale: OffScaleLevel[] = [];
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
      const span = c.barSpanAt?.(atMs) ?? null;
      const overlaps = (px: number, top: number, o: ZoneRect) => px < o.x1 && px + plateW > o.x0 && top < o.yBot && top + PLATE_H > o.yTop;
      const hitsZone = (px: number, top: number) => zones.some((o) => overlaps(px, top, o));
      // Fixed candidate order: above, below, a plate-height further each way, then the same above/below on the
      // anchor's other side. Near spots (beside the anchor) must also clear the anchor bar's own wick span;
      // far spots only the zones — the opaque plate may cover other candles, that is what it is for. The
      // flip-side spots are what save a note anchored on a zone boundary (a short's entry, zones both ways).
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
      let pick: { px: number; top: number } | null = null;
      let offset = false;
      for (const [i, cand] of tries.entries()) {
        if (cand.top < c.top || cand.top + PLATE_H > c.bottom) continue;
        const blocked = hitsZone(cand.px, cand.top) || (cand.near && span !== null && overlaps(cand.px, cand.top, span));
        if (!blocked) { pick = cand; offset = i > 0; break; }
      }
      if (!pick) {
        const top = Math.min(Math.max(above, c.top), Math.max(c.top, c.bottom - PLATE_H));
        pick = { px: pxNear, top };
        offset = top !== above;
      }
      const { px, top } = pick;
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
  return { svg: out.length ? `<g class="annotations" clip-path="url(#mm-plot)">${out.join("")}</g>` : "", offScale };
}
