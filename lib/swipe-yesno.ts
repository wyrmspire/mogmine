// A yes/no deck (id starts "yesno-"): one chart, swipe right for yes or left for no, nothing to type (Chris,
// 2026-12-26: "a yes or no type human data mine", "like tinder"). `reason` keeps how long he looked, so a quick yes
// and a slow yes can be told apart without a new column.
import type { SwipeVerdict } from "./swipe-trainer.ts";

export const YESNO_DECK_PREFIX = "yesno-";
export const YESNO_VERDICT_LABELS: Record<SwipeVerdict, string> = { something_here: "Yes", nothing_here: "No", cant_tell: "Can't tell" };
/** A card left open longer than this says he walked away, not that he was thinking. */
const LOOK_MAX_S = 600;
/** How far a card must be dragged, or how fast it must be flicked, to count. */
export const SWIPE_DRAG_PX = 90;
export const SWIPE_FLICK_PX_PER_MS = 0.5;
const SWIPE_FLICK_MIN_PX = 30;

export const isYesNoDeck = (deck: { deck_id: string }) => deck.deck_id.startsWith(YESNO_DECK_PREFIX);

/** "yes 2.3s" or "no 0.8s". */
export function yesNoReason(verdict: "something_here" | "nothing_here", lookedMs: number): string {
  const seconds = Math.min(LOOK_MAX_S, Math.max(0, lookedMs) / 1000);
  return `${verdict === "something_here" ? "yes" : "no"} ${seconds.toFixed(1)}s`;
}

const REASON = /^(yes|no) (\d{1,3}\.\d)s$/;
/** The seconds he looked, or null when `reason` is not one this deck writes for that answer. */
export function parseYesNoReason(verdict: SwipeVerdict, reason: string): number | null {
  const found = REASON.exec(reason);
  if (!found || (found[1] === "yes" ? "something_here" : "nothing_here") !== verdict) return null;
  return Number(found[2]);
}

/** What letting go of the card here means, or null to let it fall back. */
export function dragVerdict(dx: number, dy: number, ms: number): "something_here" | "nothing_here" | null {
  const far = Math.abs(dx);
  if (far <= Math.abs(dy)) return null;
  const flicked = far >= SWIPE_FLICK_MIN_PX && far / Math.max(1, ms) >= SWIPE_FLICK_PX_PER_MS;
  if (far < SWIPE_DRAG_PX && !flicked) return null;
  return dx > 0 ? "something_here" : "nothing_here";
}
