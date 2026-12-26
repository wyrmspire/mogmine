// A stops deck (id starts "stops-"): five minutes into a trade, leave the stop alone or tighten it.
// Tighten saves at once as `something_here`; `reason` is "tighten", with his words after it when he adds any.
import type { SwipeVerdict } from "./swipe-trainer.ts";

export const STOPS_DECK_PREFIX = "stops-";
export const STOPS_VERDICT_LABELS: Record<SwipeVerdict, string> = { something_here: "Tighten", nothing_here: "Leave it", cant_tell: "Can't tell" };

export const isStopsDeck = (deck: { deck_id: string }) => deck.deck_id.startsWith(STOPS_DECK_PREFIX);

export const stopsReason = (words = "") => (words.trim() ? `tighten | ${words.trim()}` : "tighten");

/** A saved tighten, read back for analysis. Null for any other reason text. */
export function parseStopsReason(reason: string): { words: string } | null {
  const found = /^tighten(?: \| ([\s\S]+))?$/.exec(reason);
  return found ? { words: found[1] ?? "" } : null;
}
