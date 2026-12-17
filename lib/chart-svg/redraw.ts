// Agent redraw v1 (chart-surfaces slice 3, MogSort ux/2026-12-16-chart-surfaces-plan.md):
// when an agent re-draws a zoned-out moment clean, the new picture travels with a one-line
// diff against the previous drawing, so a redraw can never smuggle in a new opinion as a
// new chart. Pure comparison of two parsed chart documents; no bars, no outcome, no opinion.
import type { ChartDocument } from "./document.ts";

export interface RedrawDiff {
  /** One plain line: "Same decision: stop 5,989.00 -> 5,990.00 (+1.00)". */
  line: string;
  /** Every change found, in plain words, decision-relevant first. */
  changes: string[];
  /** Symbol, timeframe and decision instant unchanged (the window may extend; that is the point of a redraw). */
  same_decision: boolean;
  /** What kills the drawn position, from its stop. Null when no stop is drawn. */
  invalidation: string | null;
  /** Earliest known-at among drawn levels/shelves/keys. Null when none states one. */
  known_from: string | null;
}

const pts = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => `${n > 0 ? "+" : "-"}${pts(Math.abs(n))}`;
const ct = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) + " CT";
const moved = (label: string, from: number, to: number) => `${label} ${pts(from)} -> ${pts(to)} (${signed(to - from)})`;

/** What kills the first drawn position: its stop, and the risk that stop implies. */
export function invalidationLine(doc: ChartDocument): string | null {
  const pos = (doc.layers.positions ?? []).find((p) => p.stop !== undefined);
  if (!pos || pos.stop === undefined) return null;
  const risk = Math.abs(pos.entry - pos.stop);
  return `dead ${pos.side === "long" ? "below" : "above"} ${pts(pos.stop)} (stop, ${pts(risk)} risk)`;
}

/** Earliest instant any drawn level, shelf or canonical key became knowable. */
export function knownFromLine(doc: ChartDocument): string | null {
  const stamps = [
    ...(doc.layers.levels ?? []).map((l) => l.known_at),
    ...(doc.layers.shelves ?? []).map((s) => s.known_at),
    ...(doc.level_keys ?? []).map((k) => k.known_at),
  ].filter((s): s is string => typeof s === "string");
  if (!stamps.length) return null;
  return `levels knowable from ${ct(stamps.sort()[0])}`;
}

export function diffChartDocuments(previous: ChartDocument, current: ChartDocument): RedrawDiff {
  const changes: string[] = [];
  if (previous.symbol !== current.symbol) changes.push(`symbol ${previous.symbol} -> ${current.symbol}`);
  if (previous.timeframe !== current.timeframe) changes.push(`timeframe ${previous.timeframe} -> ${current.timeframe}`);
  if ((previous.decision_at ?? null) !== (current.decision_at ?? null)) {
    changes.push(current.decision_at ? `decision moved to ${ct(current.decision_at)}` : "decision marker dropped");
  }

  const prevPos = previous.layers.positions ?? [];
  const curPos = current.layers.positions ?? [];
  curPos.forEach((pos, i) => {
    const before = prevPos[i];
    if (!before) { changes.push(`${pos.side} position added at ${pts(pos.entry)}`); return; }
    if (before.side !== pos.side) changes.push(`side flipped ${before.side} -> ${pos.side}`);
    if (before.entry !== pos.entry) changes.push(moved("entry", before.entry, pos.entry));
    if (before.stop === undefined && pos.stop !== undefined) changes.push(`stop added at ${pts(pos.stop)}`);
    else if (before.stop !== undefined && pos.stop === undefined) changes.push("stop dropped");
    else if (before.stop !== undefined && pos.stop !== undefined && before.stop !== pos.stop) changes.push(moved("stop", before.stop, pos.stop));
    if (before.target === undefined && pos.target !== undefined) changes.push(`target added at ${pts(pos.target)}`);
    else if (before.target !== undefined && pos.target === undefined) changes.push("target dropped");
    else if (before.target !== undefined && pos.target !== undefined && before.target !== pos.target) changes.push(moved("target", before.target, pos.target));
  });
  if (prevPos.length > curPos.length) changes.push("position dropped");

  const byLabel = <T extends { label: string }>(rows: T[] | undefined) => new Map((rows ?? []).map((r) => [r.label, r]));
  const prevLevels = byLabel(previous.layers.levels);
  const curLevels = byLabel(current.layers.levels);
  for (const [label, level] of curLevels) {
    const before = prevLevels.get(label);
    if (!before) { changes.push(`${label} added at ${pts(level.price)}`); continue; }
    if (before.price !== level.price) changes.push(moved(label, before.price, level.price));
    if ((before.known_at ?? null) !== (level.known_at ?? null) && level.known_at) {
      changes.push(`${label} knowable from ${ct(level.known_at)}${before.known_at ? ` (was ${ct(before.known_at)})` : ""}`);
    }
  }
  for (const label of prevLevels.keys()) if (!curLevels.has(label)) changes.push(`${label} dropped`);

  const prevShelves = byLabel(previous.layers.shelves);
  const curShelves = byLabel(current.layers.shelves);
  for (const [label, shelf] of curShelves) {
    const before = prevShelves.get(label);
    if (!before) { changes.push(`${label} shelf added ${pts(shelf.low)}-${pts(shelf.high)}`); continue; }
    if (before.low !== shelf.low || before.high !== shelf.high) {
      changes.push(`${label} shelf ${pts(before.low)}-${pts(before.high)} -> ${pts(shelf.low)}-${pts(shelf.high)}`);
    }
  }
  for (const label of prevShelves.keys()) if (!curShelves.has(label)) changes.push(`${label} shelf dropped`);

  if (previous.from !== current.from || previous.to !== current.to) {
    changes.push(`window ${ct(previous.from)}-${ct(previous.to)} -> ${ct(current.from)}-${ct(current.to)}`);
  }
  const prevNotes = (previous.layers.annotations ?? []).length;
  const curNotes = (current.layers.annotations ?? []).length;
  if (prevNotes !== curNotes) changes.push(`notes ${prevNotes} -> ${curNotes}`);

  const same_decision =
    previous.symbol === current.symbol &&
    previous.timeframe === current.timeframe &&
    (previous.decision_at ?? null) === (current.decision_at ?? null);
  const line = changes.length
    ? `${same_decision ? "Same decision" : "Decision changed"}: ${changes.join("; ")}`
    : "Same decision, redrawn clean - nothing moved";
  return { line, changes, same_decision, invalidation: invalidationLine(current), known_from: knownFromLine(current) };
}
