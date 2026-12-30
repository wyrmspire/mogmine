// Swipe trainer rules (Define: MogSort docs/research/2026-12-21-swipe-lab-ui-define.md).
// Pure: no React, no storage. The deck and judgment shapes follow MogMech's swipe_deck.py;
// lib/swipe-deck-import.ts reads files, so only its types may be used here.
import { swipeReasonAllowed } from "./swipe-reason.ts";
import type { SwipeDeckImportCard } from "./swipe-deck-import.ts";
import { EYE_SWIPE_MAX_ZOOM } from "./eye/swipe.ts";

export type SwipeVerdict = "something_here" | "nothing_here" | "cant_tell";

export const SWIPE_VERDICT_LABELS: Record<SwipeVerdict, string> = {
  something_here: "Something here",
  nothing_here: "Nothing here",
  cant_tell: "Can't tell",
};

/** Size is unknown for an uploaded picture until it loads. */
export interface SwipePicture { src: string; width?: number; height?: number }

export interface SwipeTrainerCard extends Pick<SwipeDeckImportCard, "card_id" | "caption" | "session_date" | "story"> {
  /** Drawn for a phone. `wide` is the same chart drawn for a desktop. */
  picture: SwipePicture;
  wide?: SwipePicture;
}

export interface SwipeTrainerDeck {
  deck_id: string;
  /** Changes whenever any card, picture or the question changes. An answer counts only for its own version. */
  deck_version: string;
  question: string;
  cards: readonly SwipeTrainerCard[];
}

/** One saved answer. There is at most one per deck version, card and judge. */
export interface SwipeJudgment {
  id: string;
  user_id: string;
  deck_id: string;
  deck_version: string;
  card_id: string;
  verdict: SwipeVerdict;
  reason: string;
  judged_at: string;
}

export type SwipePictureState = "loading" | "ready" | "failed";

export const SWIPE_REASON_MAX = 2000;
/** A new card ignores input this long, so a double tap cannot answer a card nobody has seen. */
export const SWIPE_SETTLE_MS = 400;

export const swipeJudgmentId = (deck: Pick<SwipeTrainerDeck, "deck_id" | "deck_version">, cardId: string, userId: string) =>
  [deck.deck_id, deck.deck_version, cardId, userId].map(encodeURIComponent).join(":");

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** A clean judgment, or null when it does not belong to this exact deck or breaks its rules. */
export function sanitizeSwipeJudgment(raw: unknown, deck: SwipeTrainerDeck): SwipeJudgment | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const userId = text(obj.user_id);
  const cardId = text(obj.card_id);
  const reason = text(obj.reason);
  const judgedAt = Date.parse(text(obj.judged_at));
  if (!userId || obj.deck_id !== deck.deck_id || obj.deck_version !== deck.deck_version) return null;
  if (!deck.cards.some((card) => card.card_id === cardId)) return null;
  if (typeof obj.verdict !== "string" || !Object.hasOwn(SWIPE_VERDICT_LABELS, obj.verdict)) return null;
  const verdict = obj.verdict as SwipeVerdict;
  if (!swipeReasonAllowed(deck, verdict, reason)) return null;
  if (reason.length > SWIPE_REASON_MAX || !Number.isFinite(judgedAt)) return null;
  return {
    id: swipeJudgmentId(deck, cardId, userId), user_id: userId, deck_id: deck.deck_id, deck_version: deck.deck_version,
    card_id: cardId, verdict, reason, judged_at: new Date(judgedAt).toISOString(),
  };
}

/** Clean judgments, one per card and judge. The first one saved wins. */
export function sanitizeSwipeJudgments(raw: unknown, deck: SwipeTrainerDeck): SwipeJudgment[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SwipeJudgment>();
  for (const item of raw) {
    const judgment = sanitizeSwipeJudgment(item, deck);
    if (judgment && !byId.has(judgment.id)) byId.set(judgment.id, judgment);
  }
  return [...byId.values()];
}

/** The first card without an answer, in deck order, or null when the deck is finished. */
export function nextSwipeCard(deck: SwipeTrainerDeck, judgments: readonly SwipeJudgment[]): { card: SwipeTrainerCard; index: number } | null {
  const answered = new Set(judgments.map((judgment) => judgment.card_id));
  const index = deck.cards.findIndex((card) => !answered.has(card.card_id));
  return index < 0 ? null : { card: deck.cards[index], index };
}

/** Which verdicts are on offer: until the picture can be seen, the only honest answer is "can't tell". */
export function swipeVerdictAllowed(verdict: SwipeVerdict, picture: SwipePictureState): boolean {
  return verdict === "cant_tell" || picture === "ready";
}

/** What a clear swipe means right now, or null when it must do nothing. */
export function swipeTrainerVerdict(direction: "left" | "right" | null, now: {
  picture: SwipePictureState;
  /** The reason box is open: the card is waiting for words, not another swipe. */
  reasonOpen: boolean;
  zoom: number;
  /** How long the card had been on screen when the finger went down. */
  shownForMs: number;
}): "something_here" | "nothing_here" | null {
  if (!direction || now.reasonOpen || now.zoom > EYE_SWIPE_MAX_ZOOM || now.shownForMs < SWIPE_SETTLE_MS) return null;
  const verdict = direction === "right" ? "something_here" : "nothing_here";
  return swipeVerdictAllowed(verdict, now.picture) ? verdict : null;
}
