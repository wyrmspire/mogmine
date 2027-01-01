// A call deck (id starts "calls-"): for each moment the owner says pass, or take with the prices he tapped.
// A take is saved as `something_here` with the prices in `reason`, so no table or route changes.
// The picture's price scale rides at the end of the card caption, written by the deck's builder after drawing.
import type { SwipeVerdict } from "./swipe-trainer.ts";

export const CALL_DECK_PREFIX = "calls-";
export const CALL_TICK = 0.25;
export const CALL_VERDICT_LABELS: Record<SwipeVerdict, string> = { something_here: "Take", nothing_here: "Pass", cant_tell: "Can't tell" };

/** Why he passed, in one tap. Saved as the pass's `reason`. */
export const PASS_REASONS = ["nothing here", "not yet", "no room"] as const;
export type PassReason = (typeof PASS_REASONS)[number];

export const isCallDeck = (deck: { deck_id: string }) => deck.deck_id.startsWith(CALL_DECK_PREFIX);

/** `top` and `bottom` are the price area's edges as shares of the picture's height; `high` and `low` the prices there. */
export interface CallScale { top: number; bottom: number; high: number; low: number; last: number }
export type CallPart = "stop" | "target" | "entry";
export interface Call { entry: number; stop: number | null; target: number | null }

/** The zoomed-out picture's scale, written just before the main one. */
const WIDE = / \[wide ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)\]$/;
const SCALE = / \[scale ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)\]$/;

function soundScale(parts: readonly string[]): CallScale | null {
  const [top, bottom, high, low, last] = parts.map(Number);
  return [top, bottom, high, low, last].every(Number.isFinite) && top >= 0 && bottom > top && bottom <= 1 && high > low
    ? { top, bottom, high, low, last } : null;
}

export function readCallCaption(caption: string): { words: string; scale: CallScale | null; wide: CallScale | null } {
  const found = SCALE.exec(caption);
  if (!found) return { words: caption, scale: null, wide: null };
  const before = caption.slice(0, found.index);
  const zoomed = WIDE.exec(before);
  return {
    words: zoomed ? before.slice(0, zoomed.index) : before,
    scale: soundScale(found.slice(1)),
    wide: zoomed ? soundScale([...zoomed.slice(1), found[5]]) : null,
  };
}

export const toTick = (price: number) => Math.round(price / CALL_TICK) * CALL_TICK;
/** The price at a tap `share` of the way down the picture. */
export const priceAt = (scale: CallScale, share: number) =>
  toTick(scale.high - ((share - scale.top) / (scale.bottom - scale.top)) * (scale.high - scale.low));
/** Where a price sits, as a share of the picture's height. */
export const shareOf = (scale: CallScale, price: number) =>
  scale.top + ((scale.high - price) / (scale.high - scale.low)) * (scale.bottom - scale.top);
/** Where a line is drawn. A price off this picture waits at its edge, with an arrow, until he zooms out. */
export function lineAt(scale: CallScale, price: number): { share: number; off: "" | " ↑" | " ↓" } {
  const share = shareOf(scale, price);
  if (share < scale.top) return { share: scale.top, off: " ↑" };
  return share > scale.bottom ? { share: scale.bottom, off: " ↓" } : { share, off: "" };
}
/** A tap below the price area (on the volume or QQE panels) is not a price. */
export const isPriceTap = (scale: CallScale, share: number) => share >= 0 && share <= scale.bottom;

/** Chris, 2026-12-29: "would be nice if it defaulted to 10pt stop and 1.5r". */
export const DEFAULT_STOP_POINTS = 10;
export const DEFAULT_REWARD = 1.5;
/** Prices he set himself. Any other one follows the entry and the stop. */
export interface CallOwn { stop: boolean; target: boolean }
export interface CallDraft { call: Call; own: CallOwn }

const rewardFor = (entry: number, stop: number) => toTick(entry + DEFAULT_REWARD * (entry - stop));
/** A long or short from this entry with the default stop and target. */
export function startCall(entry: number, side: "long" | "short"): CallDraft {
  const stop = toTick(entry - (side === "long" ? DEFAULT_STOP_POINTS : -DEFAULT_STOP_POINTS));
  return { call: { entry, stop, target: rewardFor(entry, stop) }, own: { stop: false, target: false } };
}
/** Move one price. A stop he has not set keeps its distance from the entry, and a target he has not set stays at 1.5R. */
export function movePart({ call, own }: CallDraft, part: CallPart, price: number): CallDraft {
  const next: Call = { ...call, [part]: price };
  const mine: CallOwn = part === "entry" ? own : { ...own, [part]: true };
  if (part === "entry" && !own.stop && call.stop !== null) next.stop = toTick(call.stop + price - call.entry);
  if (part !== "target" && !own.target && next.stop !== null) next.target = next.stop === next.entry ? null : rewardFor(next.entry, next.stop);
  return { call: next, own: mine };
}
/** "Long, 10.00 point stop, 1.5R." for a call that is ready. */
export function callSummary(call: Call): string {
  if (callProblem(call) !== null) return "";
  const risk = Math.abs(call.entry - call.stop!), reward = Math.abs(call.target! - call.entry);
  return `${call.stop! < call.entry ? "Long" : "Short"}, ${risk.toFixed(2)} point stop, ${Number((reward / risk).toFixed(2))}R.`;
}

/** What still stops this call being saved, or null when it is ready. */
export function callProblem(call: Call): string | null {
  if (call.stop === null) return "Tap Long or Short, or tap the chart where your stop goes.";
  if (call.target === null) return "Now tap your target.";
  const long = call.stop < call.entry && call.entry < call.target;
  const short = call.target < call.entry && call.entry < call.stop;
  return long || short ? null : "The stop and target must be on opposite sides of your entry.";
}

/** How the prices got there. It rides after his words, so a default he left alone never reads as a stop he chose. */
export interface CallHow {
  own: CallOwn;
  /** He moved the entry off the last price. */
  entryPlaced: boolean;
  /** He looked at the zoomed-out picture on this card. */
  zoomed: boolean;
  /** Seconds from opening the take to saving it. */
  seconds: number;
}
export interface PlacementOrigin {
  stop: "default" | "placed" | "unknown";
  /** `derived` is 1.5R worked out from a stop he set. */
  target: "default" | "derived" | "placed" | "unknown";
  entry: "last" | "placed" | "unknown";
  zoomed: boolean | null;
  seconds: number | null;
}
const UNKNOWN_ORIGIN: PlacementOrigin = { stop: "unknown", target: "unknown", entry: "unknown", zoomed: null, seconds: null };
const MARK = "placement-v2";
const MARKED = /^placement-v2 stop=(default|placed) target=(default|derived|placed)(?: entry=(last|placed) zoom=(yes|no) secs=(\d{1,5}))?$/;
/** The most the prices and the marker take up. His words get the rest. */
export const CALL_EXTRA_MAX = 200;

function placementMark({ own, entryPlaced, zoomed, seconds }: CallHow): string {
  const target = own.target ? "placed" : own.stop ? "derived" : "default";
  const secs = Math.min(99999, Math.max(0, Math.round(seconds) || 0));
  return `${MARK} stop=${own.stop ? "placed" : "default"} target=${target} entry=${entryPlaced ? "placed" : "last"} zoom=${zoomed ? "yes" : "no"} secs=${secs}`;
}

export function callReason(call: Call, words: string, how?: CallHow): string {
  if (callProblem(call) !== null) return "";
  const { entry, stop, target } = call as { entry: number; stop: number; target: number };
  const prices = `take ${stop < entry ? "long" : "short"} entry ${entry.toFixed(2)} stop ${stop.toFixed(2)} target ${target.toFixed(2)}`;
  return [prices, words.trim(), how ? placementMark(how) : ""].filter(Boolean).join(" | ");
}

const REASON = /^take (long|short) entry ([\d.]+) stop ([\d.]+) target ([\d.]+)(?: \| ([\s\S]+))?$/;

/** A saved take, read back for analysis. Null for any other reason text, and for a placement marker that is not whole. */
export function parseCallReason(reason: string) {
  const found = REASON.exec(reason);
  if (!found) return null;
  let words = found[5] ?? "";
  const cut = words.lastIndexOf(" | "); // from the end: his own words may hold, or end in, a bar
  const last = words.slice(cut < 0 ? 0 : cut + 3);
  let origin = UNKNOWN_ORIGIN;
  if (last.startsWith(MARK)) {
    const mark = MARKED.exec(last);
    if (!mark || (mark[1] === "placed" ? mark[2] === "default" : mark[2] === "derived")) return null;
    words = cut < 0 ? "" : words.slice(0, cut);
    origin = {
      stop: mark[1] as "default" | "placed", target: mark[2] as "default" | "derived" | "placed", entry: (mark[3] ?? "unknown") as PlacementOrigin["entry"],
      zoomed: mark[4] ? mark[4] === "yes" : null, seconds: mark[5] ? Number(mark[5]) : null,
    };
  }
  return { side: found[1] as "long" | "short", entry: Number(found[2]), stop: Number(found[3]), target: Number(found[4]), words, origin };
}
