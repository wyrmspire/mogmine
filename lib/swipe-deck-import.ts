// Swipe lab deck import (Define: MogSort docs/research/2026-12-21-swipe-lab-ui-define.md).
// Slice 1: load one MogMech deck package, validate it against the deck
// contract exactly as MogMech's swipe_deck.py states it, resolve every
// card picture relative to the deck file (picture_base "deck_file"),
// and produce the import manifest the attachment upload and the
// judgment store will consume. Pure file work: no uploads, no store
// writes — those are post-merge steps in the EYE seed pattern.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export const SWIPE_VERDICTS = ["something_here", "nothing_here", "cant_tell"] as const;

const FORBIDDEN_CARD_KEYS = new Set([
  "direction", "side", "outcome", "label", "labels", "pnl", "win",
  "loss", "result", "answer", "move_points", "points", "target_hit",
  "stop_hit", "exit_reason",
]);

const FORBIDDEN_STORY_PHRASES = [
  "went long", "went short", "took the long", "took the short",
  "bought", "sold", "profit", "p&l", "pnl", "winner", "loser",
  "winning trade", "losing trade", "hit the target",
  "target was hit", "hit its stop", "stop was hit",
  "stopped out", "made $", "lost $", "then it rallied",
  "then it dropped", "then it ran", "after that it",
];

export function checkNoLeaks(obj: unknown, where: string): void {
  if (obj !== null && typeof obj === "object") {
    if (Array.isArray(obj)) {
      for (const v of obj) checkNoLeaks(v, where);
      return;
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (FORBIDDEN_CARD_KEYS.has(k.toLowerCase())) {
        throw new Error(`forbidden outcome field '${k}' on ${where}`);
      }
      checkNoLeaks(v, where);
    }
  }
}

export function checkStory(card: Record<string, unknown>): void {
  if (!("story" in card)) return;
  const story = card.story;
  if (typeof story !== "string" || !story.trim()) {
    throw new Error(`card '${String(card.card_id)}' story must be plain words`);
  }
  const lowered = story.toLowerCase();
  for (const phrase of FORBIDDEN_STORY_PHRASES) {
    if (lowered.includes(phrase)) {
      throw new Error(`story on card '${String(card.card_id)}' leaks the answer: '${phrase}'`);
    }
  }
}

export interface SwipeDeckImportCard {
  card_id: string;
  caption: string;
  session_date: string | null;
  story: string | null;
  picture_file: string;
  picture_sha256: string;
  picture_byte_size: number;
  /** The zoomed-out picture. Absent on decks without one, whose version must not move. */
  wide_picture_sha256?: string;
}

export interface SwipeDeckImportManifest {
  deck_id: string;
  /** Deterministic version hash (see computeDeckVersion): answers count only for their own version. */
  deck_version: string;
  deck_kind: string;
  question: string;
  verdicts: string[];
  reason_required_on: string;
  cards: SwipeDeckImportCard[];
}

/**
 * The deck's version: a SHA-256 over the canonical manifest (question,
 * verdicts and every card's caption/story/picture hash, in deck order).
 * Reordering cards, changing any picture byte, or editing the question
 * produces a new version, so answers never bleed across versions
 * (MogSort proposals/2026-12-25-trainer-durable-store-design.md section 2).
 */
export function computeDeckVersion(manifest: Omit<SwipeDeckImportManifest, "deck_version">): string {
  const canonical = JSON.stringify({
    deck_id: manifest.deck_id,
    deck_kind: manifest.deck_kind,
    question: manifest.question,
    verdicts: manifest.verdicts,
    reason_required_on: manifest.reason_required_on,
    cards: manifest.cards.map((c) => ({
      card_id: c.card_id,
      caption: c.caption,
      session_date: c.session_date,
      story: c.story,
      picture_sha256: c.picture_sha256,
      ...(c.wide_picture_sha256 ? { wide_picture_sha256: c.wide_picture_sha256 } : {}),
    })),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export async function importSwipeDeck(deckFile: string): Promise<SwipeDeckImportManifest> {
  const raw = await readFile(deckFile, "utf8");
  const deck = JSON.parse(raw) as Record<string, unknown>;
  if (deck.picture_base !== "deck_file") {
    throw new Error(`deck picture_base must be 'deck_file', got ${JSON.stringify(deck.picture_base)}`);
  }
  if (deck.deck_kind !== "swipe") {
    throw new Error(`deck_kind must be 'swipe' for this import, got ${JSON.stringify(deck.deck_kind)}`);
  }
  const verdicts = deck.verdicts as string[];
  if (JSON.stringify(verdicts) !== JSON.stringify([...SWIPE_VERDICTS])) {
    throw new Error(`deck verdicts must be exactly ${SWIPE_VERDICTS.join("/")}`);
  }
  if (deck.reason_required_on !== "something_here") {
    throw new Error("deck reason_required_on must be 'something_here'");
  }
  if (typeof deck.deck_id !== "string" || !deck.deck_id) throw new Error("deck_id missing");
  if (typeof deck.question !== "string" || !deck.question) throw new Error("deck question missing");
  const cards = deck.cards as Record<string, unknown>[];
  if (!Array.isArray(cards) || cards.length === 0) throw new Error("deck has no cards");
  const base = path.dirname(path.resolve(deckFile));
  const seen = new Set<string>();
  const out: SwipeDeckImportCard[] = [];
  for (const card of cards) {
    for (const k of ["card_id", "picture", "caption"]) {
      if (typeof card[k] !== "string" || !(card[k] as string)) {
        throw new Error(`card missing required '${k}'`);
      }
    }
    if (seen.has(card.card_id as string)) throw new Error(`duplicate card_id '${String(card.card_id)}'`);
    seen.add(card.card_id as string);
    checkNoLeaks(card, `card '${String(card.card_id)}'`);
    checkStory(card);
    const resolved = path.resolve(base, card.picture as string);
    if (!resolved.startsWith(path.parse(resolved).root) || resolved === base) {
      throw new Error(`card '${String(card.card_id)}' picture does not resolve`);
    }
    let bytes: Buffer;
    try {
      const st = await stat(resolved);
      if (!st.isFile()) throw new Error("not a file");
      bytes = await readFile(resolved);
    } catch {
      throw new Error(`card '${String(card.card_id)}' picture not resolvable from the deck file: ${String(card.picture)}`);
    }
    let wide: Buffer | null = null;
    if (typeof card.wide_picture === "string" && card.wide_picture) {
      wide = await readFile(path.resolve(base, card.wide_picture)).catch(() => {
        throw new Error(`card '${String(card.card_id)}' picture not resolvable from the deck file: ${String(card.wide_picture)}`);
      });
    }
    out.push({
      card_id: card.card_id as string,
      caption: card.caption as string,
      session_date: typeof card.session_date === "string" ? card.session_date : null,
      story: typeof card.story === "string" ? card.story : null,
      picture_file: path.basename(resolved),
      picture_sha256: createHash("sha256").update(bytes).digest("hex"),
      picture_byte_size: bytes.length,
      ...(wide ? { wide_picture_sha256: createHash("sha256").update(wide).digest("hex") } : {}),
    });
  }
  const manifestBase = {
    deck_id: deck.deck_id,
    deck_kind: deck.deck_kind,
    question: deck.question,
    verdicts,
    reason_required_on: deck.reason_required_on,
    cards: out,
  };
  return { ...manifestBase, deck_version: computeDeckVersion(manifestBase) };
}
