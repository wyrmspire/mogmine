// Cross-layer collision layout for the SVG chart (W18). Until now each layer solved only its own
// overlaps: level pills stacked among themselves, annotation plates stepped aside from position
// zones, and nothing kept a note off a STOP label or two level names off each other. This module
// holds the shared geometry the layers resolve against: fixed boxes from higher-priority layers
// (position truth labels first, then level labels) that lower-priority items must not print over.
import { stackLabels } from "../label-stack.ts";
import { formatPrice } from "../format.ts";
import type { ChartPositionInput } from "./document.ts";

/** An axis-aligned rectangle in plot pixels (screen coordinates, yTop < yBot). */
export interface BoxRect { x0: number; x1: number; yTop: number; yBot: number }

/** True when two boxes share area. Touching edges do not count as overlapping. */
export function boxesOverlap(a: BoxRect, b: BoxRect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.yTop < b.yBot && b.yTop < a.yBot;
}

/** The box a text run occupies: baseline plus ascent/descent, width from a per-character advance. */
export function textBox(x0: number, x1: number, baseline: number, ascent = 8, descent = 3): BoxRect {
  return { x0, x1, yTop: baseline - ascent, yBot: baseline + descent };
}

export interface NameLabelItem {
  /** Wanted vertical centre of the label box, in pixels. */
  centre: number;
  /** Box height (ascent + descent). */
  height: number;
  /** Horizontal extent of the label; a fixed box only blocks when the extents also overlap. */
  x0: number;
  x1: number;
}

/**
 * Place single-column text labels (the right-edge level names) so they never overlap each other
 * or a fixed box from a higher-priority layer. Items arrive top-to-bottom. Mutual separation
 * comes from `stackLabels`; a label that still lands on a fixed box is pushed past it (down
 * first, then up) and the column is restacked. A label with no clear spot is dropped (null):
 * the caller keeps whatever else identifies the item (a level keeps its ray and price pill)
 * and reports the drop. Purely positional and deterministic.
 */
export function placeNameLabels(
  items: readonly NameLabelItem[], fixed: readonly BoxRect[], top: number, bottom: number,
): (number | null)[] {
  const alive = items.map((item, index) => ({ ...item, index }));
  const dropped = new Set<number>();
  const GAP = 1;
  let centres = new Map<number, number>();
  const restack = () => {
    const placed = stackLabels(alive.map((a) => a.centre), alive[0]?.height ?? 0, top, bottom);
    centres = new Map(alive.map((a, i) => [a.index, placed[i]]));
  };
  const boxOf = (a: (typeof alive)[number], centre: number): BoxRect => ({
    x0: a.x0, x1: a.x1, yTop: centre - a.height / 2, yBot: centre + a.height / 2,
  });
  // Each pass either clears one overlap or drops one label, so the loop is bounded.
  for (let guard = 0; guard < (items.length + 1) * (fixed.length + 2); guard += 1) {
    if (!alive.length) break;
    restack();
    let acted = false;
    for (const a of alive) {
      const centre = centres.get(a.index)!;
      const hit = fixed.find((f) => boxesOverlap(boxOf(a, centre), f));
      if (!hit) continue;
      acted = true;
      const down = hit.yBot + a.height / 2 + GAP;
      const up = hit.yTop - a.height / 2 - GAP;
      // Push past the blocker, preferring the direction that stays inside the pane.
      const target = down + a.height / 2 <= bottom ? down : up;
      if (target - a.height / 2 < top || target + a.height / 2 > bottom) {
        dropped.add(a.index);
        alive.splice(alive.indexOf(a), 1);
      } else {
        a.centre = target;
      }
      break;
    }
    if (!acted) break;
  }
  // Anything still on a fixed box after the bounded passes is dropped rather than printed over it.
  if (alive.length) {
    restack();
    for (const a of [...alive]) {
      const centre = centres.get(a.index)!;
      if (fixed.some((f) => boxesOverlap(boxOf(a, centre), f))) {
        dropped.add(a.index);
        alive.splice(alive.indexOf(a), 1);
      }
    }
    restack();
  }
  const result = new Array<number | null>(items.length).fill(null);
  for (const a of alive) result[a.index] = centres.get(a.index) ?? null;
  return result;
}

/** Per-character advance (px) for the 8 px layer labels, in the spirit of the note estimator. */
export const LABEL_CHAR_PX = 4.8;

/** The EXIT label's baseline: its natural spot, pushed below any right-edge label box of the
 * same position it would print over — an exit at the stop (or target) price sits on that
 * label's own line. Shared by the drawing layer and positionLabelRects so they never diverge. */
export function exitBaseline(xEnd: number, baseline: number, text: string, blockers: readonly BoxRect[]): number {
  let y = baseline;
  const sorted = [...blockers].sort((a, b) => a.yTop - b.yTop);
  for (let pass = 0; pass <= sorted.length; pass += 1) {
    const hit = sorted.find((b) => boxesOverlap(textBox(xEnd - text.length * LABEL_CHAR_PX, xEnd, y), b));
    if (!hit) break;
    y = Math.max(y, hit.yBot + 9);
  }
  return y;
}

/**
 * The boxes the position layer's text labels will occupy — STOP / TARGET, the entry side label,
 * the EXIT label, partial-fill labels and the stop path's final price — mirroring the drawing
 * geometry label by label. The position layer holds the chart's truth labels, so it publishes
 * these boxes and the level and annotation layers resolve against them.
 */
export function positionLabelRects(xAt: (ms: number) => number, y: (p: number) => number, right: number, positions: readonly ChartPositionInput[], symbol: string): BoxRect[] {
  const rects: BoxRect[] = [];
  const endBox = (xEnd: number, baseline: number, text: string) => textBox(xEnd - text.length * LABEL_CHAR_PX, xEnd, baseline);
  for (const p of positions) {
    const x0 = xAt(Date.parse(p.entry_at));
    const x1 = p.exit_at ? xAt(Date.parse(p.exit_at)) : right;
    const w = Math.max(2, x1 - x0);
    const yE = y(p.entry);
    const rightBoxes: BoxRect[] = [];
    for (const [edge, name] of [[p.stop, "STOP"], [p.target, "TARGET"]] as const) {
      if (edge === undefined) continue;
      const yy = y(edge);
      const box = endBox(x0 + w - 4, yy > yE ? yy + 11 : yy - 4, `${name} ${formatPrice(edge, symbol)}`);
      rects.push(box); rightBoxes.push(box);
    }
    if (p.stop_moves?.length) {
      const endX = p.exit_at ? x1 : right;
      let prevX = x0;
      let prevPrice: number | undefined;
      for (const m of p.stop_moves) { prevX = xAt(Date.parse(m.at)); prevPrice = m.price; }
      if (prevPrice !== undefined && endX > prevX) {
        const box = endBox(endX - 4, y(prevPrice) - 4, formatPrice(prevPrice, symbol));
        rects.push(box); rightBoxes.push(box);
      }
    }
    const sideText = `${p.truth === "annotation" ? "✎ " : ""}${p.side === "long" ? "LONG" : "SHORT"} ${formatPrice(p.entry, symbol)}${p.truth === "hypothetical" ? " · HYP" : ""}`;
    rects.push(textBox(x0 + 8, x0 + 8 + sideText.length * LABEL_CHAR_PX, yE - 5));
    for (const part of p.partial_exits ?? []) {
      const text = `PART ${formatPrice(part.price, symbol)}${part.qty ? ` ×${part.qty}` : ""}`;
      rects.push(endBox(xAt(Date.parse(part.at)) - 8, y(part.price) + 3, text));
    }
    if (p.exit !== undefined) {
      const text = `EXIT ${formatPrice(p.exit, symbol)}`;
      rects.push(endBox(x1 - 10, exitBaseline(x1 - 10, y(p.exit) + 3, text, rightBoxes), text));
    }
  }
  return rects;
}
