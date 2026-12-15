// Scenario drill (docs/39 thin slice): pure logic for one quick-drill card. Builds cards from archived 1m bars,
// and replays the trader's own answer against the bars that were hidden. No I/O, no clock, no React.
import { geometryIssues, snapToTick } from "../chart-svg/drag-handles.ts";
import type { TradeGeometry } from "../chart-svg/drag-handles.ts";
import { barIndexAt } from "../chart-svg/geometry.ts";
import { computeAdrBands } from "../levels.ts";
import { equityIndexSessionBounds, sessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";
import { buildRecap } from "./recap.ts";
import type { RecapLine } from "./recap.ts";

const MIN = 60_000;
export const DRILL_SYMBOL = "MES";
export const DRILL_TICK = 0.25;
/** The replay convention, named because numbers are never compared across conventions (docs/41). */
export const DRILL_POLICY = "drill-preview-v1";
/** A resting order that has not filled after this long is cancelled. */
export const ORDER_LIFE_MIN = 60;
/** A weekend/contract-roll jump bigger than this makes yesterday's levels meaningless; the day is skipped. */
const MAX_OPEN_GAP = 40;
const BARS_SENT = { "5m": 720, "15m": 720 } as const;

export type DrillTimeframe = "5m" | "15m";
export interface DrillLevel { key: "PDH" | "PDL" | "PDC" | "ONH" | "ONL" | "ADR High" | "ADR Low"; price: number; knownAt: number }

/** Everything the trader may see before answering. Nothing in here ends after `decisionAt`. */
export interface DrillCard {
  id: string;
  decisionAt: number;
  lastPrice: number;
  bars5: Candle[];
  bars15: Candle[];
  /** Minutes into the 15m bar that is still open at the decision, or null when it just closed. */
  forming15: number | null;
  levels: DrillLevel[];
  /** The story so far, in words. */
  recap: RecapLine[];
  /** A typical 5m bar, used only to space the starting handles. */
  typicalRange: number;
}

/** Combines 1m bars (sorted) into bigger ones. The last bar is partial when the source stops inside it. */
export function aggregate(bars: readonly Candle[], minutes: number): Candle[] {
  const span = minutes * MIN;
  const out: Candle[] = [];
  for (const b of bars) {
    const time = Math.floor(b.time / span) * span;
    const last = out[out.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else out.push({ ...b, time });
  }
  return out;
}

const between = (bars: readonly Candle[], from: number, to: number) =>
  bars.slice(barIndexAt(bars, from - 1) + 1, barIndexAt(bars, to - 1) + 1);
const high = (bars: readonly Candle[]) => Math.max(...bars.map((b) => b.high));
const low = (bars: readonly Candle[]) => Math.min(...bars.map((b) => b.low));

/**
 * ADR High and Low the owner's way (docs/12 LV-04): the average range of the last 14 full sessions, split either side
 * of this session's open. Nothing when the archive doesn't go back 14 sessions yet.
 */
export function adrLevels(bars: readonly Candle[], date: string, earlier: readonly string[]): DrillLevel[] {
  const ranges: number[] = [];
  for (let i = earlier.length - 1; i >= 0 && ranges.length < 14; i -= 1) {
    const s = equityIndexSessionBounds(earlier[i]);
    const session = between(bars, s.open, s.close);
    if (session.length >= 1200) ranges.push(high(session) - low(session)); // holidays and half days are skipped
  }
  const { open } = equityIndexSessionBounds(date);
  const first = bars[barIndexAt(bars, open - 1) + 1];
  if (ranges.length < 14 || !first) return [];
  const bands = computeAdrBands(first.open, ranges.reduce((a, b) => a + b, 0) / 14, DRILL_SYMBOL);
  return (["adr_high", "adr_low"] as const).flatMap((key) => bands.filter((b) => b.key === key)
    .map((b) => ({ key: key === "adr_high" ? "ADR High" as const : "ADR Low" as const, price: b.price, knownAt: open })));
}

/**
 * The moment a card stops at: the first 5m close between 9:00 and 13:30 CT where price has just arrived at yesterday's
 * high or low, or the overnight high or low (the bar before did not touch that level). Uses only bars up to that close. Null when the day has no such moment.
 */
export function findDecision(bars: readonly Candle[], date: string, prevDate: string): { at: number; levels: DrillLevel[] } | null {
  const day = equityIndexSessionBounds(date);
  const prev = equityIndexSessionBounds(prevDate);
  const cash = between(bars, prev.rthOpen, prev.rthOpen + 390 * MIN);
  const night = between(bars, day.open, day.rthOpen);
  if (cash.length < 380 || night.length < 600) return null;
  const before = bars[barIndexAt(bars, day.open - 1)];
  if (!before || Math.abs(night[0].open - before.close) > MAX_OPEN_GAP) return null;
  const cashClose = prev.rthOpen + 390 * MIN;
  const levels: DrillLevel[] = [
    { key: "PDH", price: high(cash), knownAt: cashClose },
    { key: "PDL", price: low(cash), knownAt: cashClose },
    { key: "PDC", price: cash[cash.length - 1].close, knownAt: cashClose },
    { key: "ONH", price: high(night), knownAt: day.rthOpen },
    { key: "ONL", price: low(night), knownAt: day.rthOpen },
  ];
  const touchable = levels.filter((l) => l.key !== "PDC");
  const morning = aggregate(between(bars, day.rthOpen, day.rthOpen + 300 * MIN), 5);
  const touches = (b: Candle, l: DrillLevel) => b.low <= l.price && b.high >= l.price;
  for (let i = 1; i < morning.length; i += 1) {
    const end = morning[i].time + 5 * MIN;
    if (end < day.rthOpen + 30 * MIN) continue;
    if (touchable.some((l) => touches(morning[i], l) && !touches(morning[i - 1], l))) return { at: end, levels };
  }
  return null;
}

const card1mSources = new WeakMap<DrillCard, readonly Candle[]>();
export function attachCardSource1m(card: DrillCard, bars1m: readonly Candle[]): void {
  card1mSources.set(card, bars1m);
}
export function cardSource1m(card: DrillCard): readonly Candle[] | undefined {
  return card1mSources.get(card);
}

/** The card for one decision. Bars are cut at `at` before anything is computed, so nothing later can leak in. */
export function buildCard(bars: readonly Candle[], id: string, at: number, levels: DrillLevel[]): DrillCard {
  const seen = bars.slice(0, barIndexAt(bars, at - 1) + 1);
  const tail = (minutes: number, count: number) => aggregate(seen.slice(-(count * minutes)), minutes).slice(1);
  const bars5 = tail(5, BARS_SENT["5m"]);
  const bars15 = tail(15, BARS_SENT["15m"]);
  const into = (at / MIN) % 15;
  const recent = bars5.slice(-12);
  const card: DrillCard = {
    id, decisionAt: at, lastPrice: seen[seen.length - 1].close, bars5, bars15, levels,
    recap: buildRecap(seen, MAX_OPEN_GAP),
    forming15: into === 0 ? null : into,
    typicalRange: recent.reduce((sum, b) => sum + b.high - b.low, 0) / Math.max(1, recent.length),
  };
  attachCardSource1m(card, seen);
  return card;
}

/** Every day in the archive that has a card, in a fixed shuffled order so neighbouring days are not back to back. */
export function buildDeck(bars: readonly Candle[]): Array<{ id: string; at: number; levels: DrillLevel[] }> {
  const dates = [...new Set(aggregate(bars, 60).map((b) => sessionDate(b.time)))];
  const deck: Array<{ id: string; at: number; levels: DrillLevel[]; order: number }> = [];
  for (let i = 1; i < dates.length; i += 1) {
    const found = findDecision(bars, dates[i], dates[i - 1]);
    if (!found) continue;
    let order = 2166136261;
    for (const ch of dates[i]) order = Math.imul(order ^ ch.charCodeAt(0), 16777619) >>> 0;
    deck.push({ id: `drill-${dates[i]}`, at: found.at, levels: [...found.levels, ...adrLevels(bars, dates[i], dates.slice(Math.max(0, i - 25), i))], order: Math.imul(order ^ (order >>> 15), 2246822519) >>> 0 });
  }
  return deck.sort((a, b) => a.order - b.order).map(({ id, at, levels }) => ({ id, at, levels }));
}

/** Where the handles start: entry at the last price, stop and target the same distance away. A place to drag from, not advice. */
export function startingGeometry(side: "long" | "short", card: Pick<DrillCard, "lastPrice" | "typicalRange">): Required<TradeGeometry> {
  const dir = side === "long" ? 1 : -1;
  const gap = Math.max(2, card.typicalRange * 1.5);
  const snap = (p: number) => snapToTick(p, DRILL_TICK);
  return { side, entry: snap(card.lastPrice), stop: snap(card.lastPrice - dir * gap), target: snap(card.lastPrice + dir * gap) };
}

export type OrderKind = "market" | "limit" | "stop";
/** An entry left at the last price is "get me in now"; a better price is a limit, a worse one is a stop order. */
export function orderKind(g: Pick<Required<TradeGeometry>, "side" | "entry">, lastPrice: number): OrderKind {
  if (g.entry === lastPrice) return "market";
  return (g.entry < lastPrice) === (g.side === "long") ? "limit" : "stop";
}

/** The trader's gut call on the move into the level: a fake-out, or the real thing. Optional, and not scored yet. */
export const DRILL_READS = ["fooling", "running"] as const;
export type DrillRead = (typeof DRILL_READS)[number];

export type DrillAnswer = { note: string; read?: DrillRead } & (
  | ({ action: "long" | "short" } & Omit<Required<TradeGeometry>, "side">)
  | { action: "wait" | "no-trade" });

/** Checks an untrusted answer. Returns a clean copy, or the plain-words reason it can't be saved. */
export function parseAnswer(raw: unknown): { ok: true; value: DrillAnswer } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (typeof raw !== "object" || raw === null) return fail("No answer was sent.");
  const r = raw as Record<string, unknown>;
  const note = r.note === undefined ? "" : r.note;
  if (typeof note !== "string" || note.length > 2000) return fail("The note is too long (2,000 characters at most).");
  if (r.read !== undefined && !(DRILL_READS as readonly unknown[]).includes(r.read)) return fail("Pick fooling or running, or leave it blank.");
  const said = { note, ...(r.read !== undefined ? { read: r.read as DrillRead } : {}) };
  if (r.action === "wait" || r.action === "no-trade") return { ok: true, value: { action: r.action, ...said } };
  if (r.action !== "long" && r.action !== "short") return fail("Pick long, short, wait or no trade.");
  const price = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && snapToTick(v, DRILL_TICK) === v;
  const { entry, stop, target } = r;
  if (!price(entry) || !price(stop) || !price(target)) return fail("Entry, stop and target all need a price.");
  const issues = geometryIssues({ side: r.action, entry, stop, target });
  if (issues.some((i) => i.startsWith("stop"))) return fail(`The stop has to be ${r.action === "long" ? "below" : "above"} your entry.`);
  if (issues.length) return fail(`The target has to be ${r.action === "long" ? "above" : "below"} your entry.`);
  return { ok: true, value: { action: r.action, entry, stop, target, ...said } };
}

export type DrillOutcome = "target" | "stop" | "time" | "no-fill" | "cant-tell" | "no-position";
export interface DrillResult {
  policy: typeof DRILL_POLICY;
  outcome: DrillOutcome;
  order: OrderKind | null;
  fill: number | null; fillAt: number | null;
  exit: number | null; exitAt: number | null;
  points: number | null;
  /** Points divided by the risk the trader drew (entry to stop). */
  r: number | null;
  /** Furthest price went the trade's way before it ended, in points. */
  best: number | null;
}

/**
 * Replays the answer on the hidden 1m bars. Stops fill at the stop, or at the open when price gaps past it. Targets
 * fill on a touch. One 1m bar that could have done either thing first is "cant-tell": never guessed. Still open at the
 * cash close (3:00 CT) means out at that price. No commissions.
 */
export function replayAnswer(answer: DrillAnswer, hidden: readonly Candle[], lastPrice: number): DrillResult {
  const empty: DrillResult = { policy: DRILL_POLICY, outcome: "no-position", order: null, fill: null, fillAt: null, exit: null, exitAt: null, points: null, r: null, best: null };
  if (!("entry" in answer) || !hidden.length) return empty;
  const side = answer.action;
  const dir = side === "long" ? 1 : -1;
  const order = orderKind({ side, entry: answer.entry }, lastPrice);
  const start = hidden[0].time;
  let fill: number | null = null;
  let fillAt = 0;
  let best = 0;
  const done = (outcome: DrillOutcome, exit: number | null, exitAt: number): DrillResult => {
    const points = exit === null || fill === null ? null : (exit - fill) * dir;
    return { policy: DRILL_POLICY, outcome, order, fill, fillAt, exit, exitAt, points,
      r: points === null ? null : points / Math.abs(answer.entry - answer.stop), best: fill === null ? null : Math.max(0, best, points ?? 0) };
  };
  for (const b of hidden) {
    const favorable = dir === 1 ? b.high : b.low;
    const adverse = dir === 1 ? b.low : b.high;
    let fresh = false; // filled part-way through this bar, so what came first inside it may be unknowable
    if (fill === null) {
      if (b.time >= start + ORDER_LIFE_MIN * MIN) break;
      if (order === "market") fill = b.open;
      else {
        const better = (b.open - answer.entry) * dir; // below 0: the open is cheaper than the order price
        const past = order === "limit" ? better <= 0 : better >= 0;
        if (past) fill = b.open;
        else if (order === "limit" ? (adverse - answer.entry) * dir <= 0 : (favorable - answer.entry) * dir >= 0) { fill = answer.entry; fresh = true; }
      }
      if (fill === null) continue;
      fillAt = b.time;
    }
    const gapStop = !fresh && (b.open - answer.stop) * dir <= 0;
    if (gapStop) return done("stop", b.open, b.time);
    if (!fresh && (b.open - answer.target) * dir >= 0) return done("target", b.open, b.time);
    const hitStop = (adverse - answer.stop) * dir <= 0;
    const hitTarget = (favorable - answer.target) * dir >= 0;
    // Filled mid-bar: a limit is filled on the way to the stop, a stop order on the way to the target, so that one is
    // certain. The far side may have traded before the fill, which 1m bars cannot settle.
    const unsure = (hitStop && hitTarget) || (fresh && ((order === "limit" && hitTarget) || (order === "stop" && hitStop)));
    if (unsure) return done("cant-tell", null, b.time);
    if (hitStop) return done("stop", answer.stop, b.time);
    if (hitTarget) return done("target", answer.target, b.time);
    if (!fresh) best = Math.max(best, (favorable - fill) * dir);
  }
  if (fill === null) return { ...empty, outcome: "no-fill", order };
  const last = hidden[hidden.length - 1];
  return done("time", last.close, last.time);
}

/** How far price travelled each way in the next hour, for answers without a position. */
export function nextHour(hidden: readonly Candle[], lastPrice: number): { up: number; down: number } | null {
  const hour = hidden.filter((b) => b.time < hidden[0].time + 60 * MIN);
  return hour.length ? { up: Math.max(0, high(hour) - lastPrice), down: Math.max(0, lastPrice - low(hour)) } : null;
}

/** The hidden bars a card may reveal: from the decision to that day's cash close. */
export function hiddenBars(bars: readonly Candle[], at: number): Candle[] {
  return between(bars, at, equityIndexSessionBounds(sessionDate(at)).rthOpen + 390 * MIN);
}
