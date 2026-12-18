// Agent redraw v1 (chart-surfaces slice 3, MogSort ux/2026-12-16-chart-surfaces-plan.md):
// when an agent re-draws a zoned-out moment clean, the new picture travels with a one-line
// diff against the previous drawing, so a redraw can never smuggle in a new opinion as a
// new chart. Pure comparison of two parsed chart documents; no bars, no outcome, no opinion.
// Review 2026-12-17: the first cut compared prices only, so a role flip, a truth-class
// change, a rewritten note, a dropped known_at, an added canonical level key, a
// levels_at switch to hindsight, or an added exit all reported "nothing moved".
// Every field that can change what the picture claims is compared below.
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
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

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

/** Rows grouped by label, occurrence order kept: two levels may share a label, and
 *  collapsing them into one map entry misreports the second as a move of the first. */
function byLabel<T extends { label: string }>(rows: T[] | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows ?? []) out.set(row.label, [...(out.get(row.label) ?? []), row]);
  return out;
}

function knownAtChange(changes: string[], label: string, before: string | undefined, now: string | undefined): void {
  if ((before ?? null) === (now ?? null)) return;
  if (now) changes.push(`${label} knowable from ${ct(now)}${before ? ` (was ${ct(before)})` : ""}`);
  else changes.push(`${label} known-at dropped (was ${ct(before as string)})`);
}

function truthChange(changes: string[], label: string, before: string | undefined, now: string | undefined): void {
  if ((before ?? null) !== (now ?? null)) changes.push(`${label} truth ${before ?? "unstated"} -> ${now ?? "unstated"}`);
}

export function diffChartDocuments(previous: ChartDocument, current: ChartDocument): RedrawDiff {
  const changes: string[] = [];
  if (previous.symbol !== current.symbol) changes.push(`symbol ${previous.symbol} -> ${current.symbol}`);
  if (previous.timeframe !== current.timeframe) changes.push(`timeframe ${previous.timeframe} -> ${current.timeframe}`);
  if ((previous.decision_at ?? null) !== (current.decision_at ?? null)) {
    changes.push(current.decision_at ? `decision moved to ${ct(current.decision_at)}` : "decision marker dropped");
  }
  // Causal framing: resolving canonical levels at chart end instead of entry is
  // hindsight, and swapping the source trade/session is a different picture entirely.
  if ((previous.levels_at ?? null) !== (current.levels_at ?? null)) {
    changes.push(`levels resolved at ${current.levels_at ?? "default"} (was ${previous.levels_at ?? "default"})`);
  }
  if ((previous.trade_id ?? null) !== (current.trade_id ?? null)) changes.push("source trade changed");
  if ((previous.practice_session_id ?? null) !== (current.practice_session_id ?? null)) changes.push("practice session changed");
  if ((previous.title ?? null) !== (current.title ?? null) && current.title) changes.push(`title now "${short(current.title)}"`);

  const prevPos = previous.layers.positions ?? [];
  const curPos = current.layers.positions ?? [];
  curPos.forEach((pos, i) => {
    const before = prevPos[i];
    if (!before) { changes.push(`${pos.side} position added at ${pts(pos.entry)}`); return; }
    if (before.side !== pos.side) changes.push(`side flipped ${before.side} -> ${pos.side}`);
    if (before.entry !== pos.entry) changes.push(moved("entry", before.entry, pos.entry));
    if (before.entry_at !== pos.entry_at) changes.push(`entry time ${ct(before.entry_at)} -> ${ct(pos.entry_at)}`);
    if (before.stop === undefined && pos.stop !== undefined) changes.push(`stop added at ${pts(pos.stop)}`);
    else if (before.stop !== undefined && pos.stop === undefined) changes.push("stop dropped");
    else if (before.stop !== undefined && pos.stop !== undefined && before.stop !== pos.stop) changes.push(moved("stop", before.stop, pos.stop));
    if (before.target === undefined && pos.target !== undefined) changes.push(`target added at ${pts(pos.target)}`);
    else if (before.target !== undefined && pos.target === undefined) changes.push("target dropped");
    else if (before.target !== undefined && pos.target !== undefined && before.target !== pos.target) changes.push(moved("target", before.target, pos.target));
    if (before.exit === undefined && pos.exit !== undefined) changes.push(`exit added at ${pts(pos.exit)}`);
    else if (before.exit !== undefined && pos.exit === undefined) changes.push("exit dropped");
    else if (before.exit !== undefined && pos.exit !== undefined && before.exit !== pos.exit) changes.push(moved("exit", before.exit, pos.exit));
    truthChange(changes, "position", before.truth, pos.truth);
    const movesBefore = (before.stop_moves ?? []).length;
    const movesNow = (pos.stop_moves ?? []).length;
    if (movesBefore !== movesNow) changes.push(`stop moves ${movesBefore} -> ${movesNow}`);
    const partialsBefore = (before.partial_exits ?? []).length;
    const partialsNow = (pos.partial_exits ?? []).length;
    if (partialsBefore !== partialsNow) changes.push(`partial exits ${partialsBefore} -> ${partialsNow}`);
  });
  if (prevPos.length > curPos.length) changes.push(curPos.length ? "position dropped" : "all positions dropped");

  const prevLevels = byLabel(previous.layers.levels);
  const curLevels = byLabel(current.layers.levels);
  for (const [label, rows] of curLevels) {
    const befores = prevLevels.get(label) ?? [];
    rows.forEach((level, i) => {
      const before = befores[i];
      if (!before) { changes.push(`${label} added at ${pts(level.price)}`); return; }
      if (before.price !== level.price) changes.push(moved(label, before.price, level.price));
      if (before.role !== level.role) changes.push(`${label} role ${before.role} -> ${level.role}`);
      truthChange(changes, label, before.truth, level.truth);
      knownAtChange(changes, label, before.known_at, level.known_at);
    });
  }
  for (const [label, rows] of prevLevels) {
    const kept = (curLevels.get(label) ?? []).length;
    for (let i = kept; i < rows.length; i++) changes.push(`${label} dropped`);
  }

  // Canonical levels named by key are drawn levels too; adding one is adding a level.
  const prevKeys = new Map((previous.level_keys ?? []).map((k) => [k.key, k]));
  const curKeys = new Map((current.level_keys ?? []).map((k) => [k.key, k]));
  for (const [key, row] of curKeys) {
    const before = prevKeys.get(key);
    if (!before) { changes.push(`${key} level added`); continue; }
    knownAtChange(changes, key, before.known_at, row.known_at);
  }
  for (const key of prevKeys.keys()) if (!curKeys.has(key)) changes.push(`${key} level dropped`);

  const prevShelves = byLabel(previous.layers.shelves);
  const curShelves = byLabel(current.layers.shelves);
  for (const [label, rows] of curShelves) {
    const befores = prevShelves.get(label) ?? [];
    rows.forEach((shelf, i) => {
      const before = befores[i];
      if (!before) { changes.push(`${label} shelf added ${pts(shelf.low)}-${pts(shelf.high)}`); return; }
      if (before.low !== shelf.low || before.high !== shelf.high) {
        changes.push(`${label} shelf ${pts(before.low)}-${pts(before.high)} -> ${pts(shelf.low)}-${pts(shelf.high)}`);
      }
      if (before.constituents.join(",") !== shelf.constituents.join(",")) {
        changes.push(`${label} shelf constituents ${before.constituents.join("+") || "none"} -> ${shelf.constituents.join("+") || "none"}`);
      }
      knownAtChange(changes, `${label} shelf`, before.known_at, shelf.known_at);
    });
  }
  for (const [label, rows] of prevShelves) {
    const kept = (curShelves.get(label) ?? []).length;
    for (let i = kept; i < rows.length; i++) changes.push(`${label} shelf dropped`);
  }

  // Indicator framing is part of the claim: adding VWAP bands or an EMA reframes the moment.
  const framing = (doc: ChartDocument): string[] => {
    const l = doc.layers;
    const names: string[] = [];
    if (l.vwap) names.push("vwap");
    if (l.vwap_bands) names.push("vwap bands");
    if (l.weekly_vwap) names.push("weekly vwap");
    if (l.overnight_vwap) names.push("overnight vwap");
    if (l.value_area) names.push("value area");
    if (l.opening_range) names.push(`opening range ${l.opening_range}`);
    if (l.settlement_zone) names.push("settlement zone");
    for (const period of l.ema ?? []) names.push(`ema ${period}`);
    if (doc.cluster_shelves) names.push("clustered shelves");
    return names;
  };
  const framingBefore = framing(previous);
  const framingNow = framing(current);
  const framingAdded = framingNow.filter((n) => !framingBefore.includes(n));
  const framingDropped = framingBefore.filter((n) => !framingNow.includes(n));
  if (framingAdded.length) changes.push(`framing added: ${framingAdded.join(", ")}`);
  if (framingDropped.length) changes.push(`framing dropped: ${framingDropped.join(", ")}`);

  if (previous.from !== current.from || previous.to !== current.to) {
    changes.push(`window ${ct(previous.from)}-${ct(previous.to)} -> ${ct(current.from)}-${ct(current.to)}`);
  }
  // Notes carry opinion in words; a same-count rewrite is still a new opinion.
  const prevNotes = previous.layers.annotations ?? [];
  const curNotes = current.layers.annotations ?? [];
  curNotes.forEach((note, i) => {
    const before = prevNotes[i];
    if (!before) { changes.push(`note added: "${short(note.text)}"`); return; }
    if (before.text !== note.text) changes.push(`note rewritten: "${short(before.text)}" -> "${short(note.text)}"`);
    if (before.price !== note.price) changes.push(moved("note price", before.price, note.price));
    if (before.at !== note.at) changes.push(`note time ${ct(before.at)} -> ${ct(note.at)}`);
    truthChange(changes, "note", before.truth, note.truth);
  });
  for (let i = curNotes.length; i < prevNotes.length; i++) changes.push(`note dropped: "${short(prevNotes[i].text)}"`);

  const same_decision =
    previous.symbol === current.symbol &&
    previous.timeframe === current.timeframe &&
    (previous.decision_at ?? null) === (current.decision_at ?? null);
  const line = changes.length
    ? `${same_decision ? "Same decision" : "Decision changed"}: ${changes.join("; ")}`
    : "Same decision, redrawn clean - nothing moved";
  return { line, changes, same_decision, invalidation: invalidationLine(current), known_from: knownFromLine(current) };
}
