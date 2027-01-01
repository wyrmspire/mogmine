// Server-side read for the swipe trainer: the owner's seeded deck, its private pictures as short-lived links, and the
// answers already saved. Every query runs as the signed-in owner (RLS). Nothing here knows how a card turned out: the
// tables hold no outcome, and the known answers stay with the deck's maker until the answers are in.
import { PLAN_ATTACHMENT_BUCKET, PLAN_ATTACHMENT_TABLE } from "../agent/plan-attachment-storage.ts";
import type { SwipeJudgment, SwipeTrainerDeck } from "../swipe-trainer.ts";
import { isManageDeck } from "../manage-trade.ts";
import { isCallDeck } from "../swipe-call.ts";
import type { SwipeDbError } from "./server.ts";

/** Long enough to work through a deck without a picture link running out. */
export const SWIPE_PICTURE_URL_TTL_SECONDS = 3600;
const MAX_DECKS = 20;
/** Read before the kind is known, so many decks of one kind cannot hide the other. */
const DECK_ROWS = 500;

export interface SwipeReadQuery extends PromiseLike<{ data: unknown; error: SwipeDbError | null }> {
  eq(column: string, value: string): SwipeReadQuery;
  in(column: string, values: readonly string[]): SwipeReadQuery;
  order(column: string, options: { ascending: boolean }): SwipeReadQuery;
  limit(count: number): SwipeReadQuery;
}

export interface SwipeReadDb {
  from(table: string): { select(columns: string): SwipeReadQuery };
  storage: {
    from(bucket: string): {
      createSignedUrls(paths: string[], expiresIn: number): PromiseLike<{
        data: { path: string | null; signedUrl: string; error: string | null }[] | null;
        error: { message: string } | null;
      }>;
    };
  };
}

export interface SwipeDeckRead { deck: SwipeTrainerDeck; judgments: Omit<SwipeJudgment, "id">[] }

export type SwipeDeckReadResult =
  /** `value` is null when no complete deck has been seeded. */
  | { ok: true; value: SwipeDeckRead | null }
  | { ok: false; message: string };

/** "place": decks where he sets entry, stop and target. "manage": decks where he then runs the trade. "swipe": every other deck. */
export type SwipeDeckKind = "swipe" | "place" | "manage";
export const kindOf = (deck: { deck_id: string }): SwipeDeckKind => (isCallDeck(deck) ? "place" : isManageDeck(deck) ? "manage" : "swipe");
/** The kind a link asks for. Anything unknown is the yes/no kind. */
export const readDeckKind = (raw: string | null): SwipeDeckKind => (raw === "place" || raw === "manage" ? raw : "swipe");

/**
 * Decks whose question he could not answer as asked (Chris, 2026-12-27: long or short, and about to break or already
 * broken?). They stay in the database with any answers; the swiper does not offer them. A better deck replaces each.
 */
export const SET_ASIDE_DECKS: ReadonlySet<string> = new Set([
  "yesno-v1", "yesno-4b0b8723", "yesno-dd99ffee",
  "yesno-409de986", // "Is the push still intact here?" with no side named
  "yesno-61bac531", // "Is price too stretched to chase here?" with no side named
]);

interface DeckRow { deck_id: string; deck_version: string; question: string; card_count: number }
interface CardRow { card_id: string; caption: string; session_date: string | null; story: string | null; attachment_id: string; wide_attachment_id?: string | null }

const failed = (what: string, error?: { message?: string } | null): SwipeDeckReadResult =>
  ({ ok: false, message: `${what}: ${error?.message ?? "not available"}` });

/**
 * The newest complete deck that still has a card to answer, or the newest complete one when all are finished.
 * The seed script writes the deck row first and the cards last, so a deck with missing cards is a seed that stopped
 * halfway and is passed over.
 */
export async function readSwipeDeck(db: SwipeReadDb, userId: string, kind: SwipeDeckKind = "swipe"): Promise<SwipeDeckReadResult> {
  const decks = await db.from("mogmine_swipe_decks").select("deck_id,deck_version,question,card_count")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(DECK_ROWS);
  if (decks.error) return failed("Decks", decks.error);

  let pick: { row: DeckRow; cards: CardRow[]; judgments: Omit<SwipeJudgment, "id">[] } | null = null;
  const ofKind = ((decks.data ?? []) as DeckRow[]).filter((row) => !SET_ASIDE_DECKS.has(row.deck_id) && kindOf(row) === kind);
  for (const row of ofKind.slice(0, MAX_DECKS)) {
    const mine = (table: string, columns: string) => db.from(table).select(columns)
      .eq("user_id", userId).eq("deck_id", row.deck_id).eq("deck_version", row.deck_version);
    const [cards, judgments] = await Promise.all([
      mine("mogmine_swipe_cards", "card_id,caption,session_date,story,attachment_id,wide_attachment_id").order("card_order", { ascending: true }),
      mine("mogmine_swipe_judgments", "user_id,deck_id,deck_version,card_id,verdict,reason,judged_at"),
    ]);
    if (cards.error) return failed("Cards", cards.error);
    if (judgments.error) return failed("Answers", judgments.error);
    const found = { row, cards: (cards.data ?? []) as CardRow[], judgments: (judgments.data ?? []) as Omit<SwipeJudgment, "id">[] };
    if (found.cards.length === 0 || found.cards.length !== row.card_count) continue;
    pick ??= found;
    if (found.judgments.length < found.cards.length) { pick = found; break; }
  }
  if (!pick) return { ok: true, value: null };

  const files = await db.from(PLAN_ATTACHMENT_TABLE).select("id,storage_path").in("id", pick.cards.flatMap((card) => [card.attachment_id, card.wide_attachment_id ?? []].flat()));
  if (files.error) return failed("Pictures", files.error);
  const pathOf = new Map(((files.data ?? []) as { id: string; storage_path: string }[]).map((file) => [file.id, file.storage_path]));
  const signed = await db.storage.from(PLAN_ATTACHMENT_BUCKET).createSignedUrls([...pathOf.values()], SWIPE_PICTURE_URL_TTL_SECONDS);
  if (signed.error) return failed("Pictures", signed.error);
  const urlOf = new Map((signed.data ?? []).filter((file) => !file.error && file.signedUrl).map((file) => [file.path, file.signedUrl]));

  const cards: SwipeTrainerDeck["cards"][number][] = [];
  for (const card of pick.cards) {
    const src = urlOf.get(pathOf.get(card.attachment_id) ?? "");
    // One missing picture fails the whole read: a deck with a hole in it would be judged as if it were complete.
    if (!src) return failed(`Picture for card ${card.card_id}`);
    const wide = card.wide_attachment_id ? urlOf.get(pathOf.get(card.wide_attachment_id) ?? "") : undefined;
    if (card.wide_attachment_id && !wide) return failed(`Zoomed-out picture for card ${card.card_id}`);
    cards.push({ card_id: card.card_id, caption: card.caption, session_date: card.session_date, story: card.story, picture: { src }, ...(wide ? { wide: { src: wide } } : {}) });
  }
  const { deck_id, deck_version, question } = pick.row;
  return { ok: true, value: { deck: { deck_id, deck_version, question, cards }, judgments: pick.judgments } };
}
