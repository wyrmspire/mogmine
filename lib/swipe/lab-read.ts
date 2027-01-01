// Server-side read for the Swipe Lab: every complete deck and how many of its cards are answered. No answer leaves here,
// only the count. Runs as the signed-in owner (RLS).
import { SET_ASIDE_DECKS, kindOf, type SwipeDeckKind, type SwipeReadDb } from "./deck-read.ts";

const DECK_ROWS = 200;

export interface SwipeLabDeck {
  deck_id: string; question: string; kind: SwipeDeckKind; card_count: number; answered: number; created_at: string;
  /** The one its page opens now: the newest unfinished deck of its kind. */
  next: boolean;
}
export type SwipeLabRead = { ok: true; value: SwipeLabDeck[] } | { ok: false; message: string };

interface Row { deck_id: string; deck_version: string; question: string; card_count: number; created_at: string }

export async function readSwipeLabDecks(db: Pick<SwipeReadDb, "from">, userId: string): Promise<SwipeLabRead> {
  const rows = await db.from("mogmine_swipe_decks").select("deck_id,deck_version,question,card_count,created_at")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(DECK_ROWS);
  if (rows.error) return { ok: false, message: `Decks: ${rows.error.message ?? "not available"}` };
  const decks = ((rows.data ?? []) as Row[]).filter((row) => !SET_ASIDE_DECKS.has(row.deck_id));
  // One deck at a time: a single read of every answer would stop at the database's row limit and count short.
  const counts = await Promise.all(decks.map(async (row) => {
    const mine = (table: string) => db.from(table).select("card_id").eq("user_id", userId).eq("deck_id", row.deck_id).eq("deck_version", row.deck_version);
    const [cards, answers] = await Promise.all([mine("mogmine_swipe_cards"), mine("mogmine_swipe_judgments")]);
    return cards.error || answers.error ? null : { cards: (cards.data as unknown[] | null)?.length ?? 0, answered: (answers.data as unknown[] | null)?.length ?? 0 };
  }));
  if (counts.includes(null)) return { ok: false, message: "Cards or answers: not available" };
  const opened = new Set<SwipeDeckKind>();
  const value: SwipeLabDeck[] = [];
  decks.forEach((row, i) => {
    const count = counts[i]!;
    if (count.cards === 0 || count.cards !== row.card_count) return; // a seed that stopped halfway
    const kind = kindOf(row);
    const next = count.answered < row.card_count && !opened.has(kind);
    if (next) opened.add(kind);
    value.push({ deck_id: row.deck_id, question: row.question, kind, card_count: row.card_count, answered: count.answered, created_at: row.created_at, next });
  });
  return { ok: true, value };
}
