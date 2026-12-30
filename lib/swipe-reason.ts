// The one rule for what an answer's `reason` may hold, by kind of deck. The page and the server both use it.
import { isManageDeck, parseManageReason } from "./manage-trade.ts";
import { PASS_REASONS, isCallDeck } from "./swipe-call.ts";
import type { SwipeVerdict } from "./swipe-trainer.ts";
import { isYesNoDeck, parseYesNoReason } from "./swipe-yesno.ts";

/** Which words an answer may carry: a keep or take needs some, a pass on a call or manage deck may name a listed reason, nothing else has any. A manage deck's take must be a whole saved trade. */
export function swipeReasonAllowed(deck: { deck_id: string }, verdict: SwipeVerdict, reason: string): boolean {
  if (isYesNoDeck(deck) && verdict !== "cant_tell") return parseYesNoReason(verdict, reason) !== null;
  if (verdict === "something_here") return isManageDeck(deck) ? parseManageReason(reason) !== null : reason !== "";
  return reason === "" || (verdict === "nothing_here" && (isCallDeck(deck) || isManageDeck(deck)) && (PASS_REASONS as readonly string[]).includes(reason));
}
