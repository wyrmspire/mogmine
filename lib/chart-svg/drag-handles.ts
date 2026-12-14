// Drag-handle contract for the Scenario route (docs/42): the pure geometry/state layer an
// interactive overlay over the canonical SVG will use. No DOM, no React — the route owns
// pointer events and rendering; this module owns what a drag MEANS, so it is testable now
// and the UI cannot invent its own geometry later.
//
// Rules: prices snap to the instrument tick; a drag never silently clamps or swaps roles —
// crossing geometry is reported as an issue for the UI to show, and the state keeps the
// user's actual numbers (judgment first, docs/39). Entry/stop/target are independently
// optional: no-trade and wait-for-condition answers carry no handles at all.
export type DragHandleKind = "entry" | "stop" | "target";
export interface TradeGeometry { side: "long" | "short"; entry?: number; stop?: number; target?: number }
export interface PriceScale { top: number; bottom: number; priceHigh: number; priceLow: number }
export interface DragHandle { kind: DragHandleKind; price: number; y: number }
export type GeometryIssue =
  | "stop_not_beyond_entry" | "target_not_beyond_entry" | "stop_equals_entry" | "target_equals_entry";

export const yForPrice = (s: PriceScale, price: number): number =>
  s.top + ((s.priceHigh - price) / (s.priceHigh - s.priceLow)) * (s.bottom - s.top);
export const priceForY = (s: PriceScale, y: number): number =>
  s.priceHigh - ((y - s.top) / (s.bottom - s.top)) * (s.priceHigh - s.priceLow);

/** Snap to the tick grid (MES/MNQ 0.25). Half-ticks round up; result is float-clean. */
export function snapToTick(price: number, tick: number): number {
  if (!(tick > 0)) return price;
  return Math.round(Math.round(price / tick) * tick * 1e6) / 1e6;
}

export function buildHandles(g: TradeGeometry, s: PriceScale): DragHandle[] {
  return (["entry", "stop", "target"] as const)
    .filter((k) => g[k] !== undefined)
    .map((k) => ({ kind: k, price: g[k]!, y: yForPrice(s, g[k]!) }));
}

/** Nearest handle within tolerancePx (default 10, a finger-friendly grab band); ties go to
 * the earlier kind in entry/stop/target order so overlapping handles resolve deterministically. */
export function hitTest(handles: readonly DragHandle[], y: number, tolerancePx = 10): DragHandleKind | null {
  let best: DragHandle | null = null;
  for (const h of handles) {
    if (Math.abs(h.y - y) <= tolerancePx && (!best || Math.abs(h.y - y) < Math.abs(best.y - y))) best = h;
  }
  return best?.kind ?? null;
}

export function geometryIssues(g: TradeGeometry): GeometryIssue[] {
  const issues: GeometryIssue[] = [];
  if (g.entry === undefined) return issues;
  const dir = g.side === "long" ? 1 : -1;
  if (g.stop !== undefined) {
    if (g.stop === g.entry) issues.push("stop_equals_entry");
    else if ((g.entry - g.stop) * dir < 0) issues.push("stop_not_beyond_entry");
  }
  if (g.target !== undefined) {
    if (g.target === g.entry) issues.push("target_equals_entry");
    else if ((g.target - g.entry) * dir < 0) issues.push("target_not_beyond_entry");
  }
  return issues;
}

/** Apply one drag (or numeric edit): snap, set, report — never clamp, never swap. */
export function applyDrag(g: TradeGeometry, kind: DragHandleKind, rawPrice: number, tick: number):
  { geometry: TradeGeometry; issues: GeometryIssue[] } {
  const geometry = { ...g, [kind]: snapToTick(rawPrice, tick) };
  return { geometry, issues: geometryIssues(geometry) };
}

/** Keyboard nudge: whole ticks, same snap/report path as a drag. */
export const nudge = (g: TradeGeometry, kind: DragHandleKind, ticks: number, tick: number) =>
  g[kind] === undefined ? { geometry: g, issues: geometryIssues(g) } : applyDrag(g, kind, g[kind]! + ticks * tick, tick);

/** Readout for the response panel: distances in points and ticks; R only when both legs exist. */
export function geometryReadout(g: TradeGeometry, tick: number):
  { riskPoints: number | null; rewardPoints: number | null; riskTicks: number | null; rewardTicks: number | null; rMultiple: number | null } {
  const risk = g.entry !== undefined && g.stop !== undefined ? Math.abs(g.entry - g.stop) : null;
  const reward = g.entry !== undefined && g.target !== undefined ? Math.abs(g.target - g.entry) : null;
  return {
    riskPoints: risk, rewardPoints: reward,
    riskTicks: risk !== null && tick > 0 ? Math.round(risk / tick) : null,
    rewardTicks: reward !== null && tick > 0 ? Math.round(reward / tick) : null,
    rMultiple: risk && reward !== null ? reward / risk : null,
  };
}
