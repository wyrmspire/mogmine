// Server-side gate for the swipe trainer durable store (MogSort
// proposals/2026-12-25-trainer-durable-store-design.md). Thin wrapper over
// the owner's data client (RLS applies): validation lives here, table
// access stays in this module, and SQLSTATEs map to HTTP statuses like
// lib/eye/server.ts. A missing table (migration prepared, not applied) is
// unavailable, never a partial write — the gate fails closed.
import { swipeReasonAllowed } from "../swipe-reason.ts";
import { SWIPE_REASON_MAX } from "../swipe-trainer.ts";
import type { SwipeVerdict } from "../swipe-trainer.ts";
import { SWIPE_VERDICTS } from "../swipe-deck-import.ts";

export interface SwipeDbError { code?: string; message?: string }

export interface SwipeQuery extends PromiseLike<{ data: unknown; error: SwipeDbError | null }> {
  eq(column: string, value: string): SwipeQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: SwipeDbError | null }>;
}

export interface SwipeDb {
  from(table: string): {
    select(columns?: string): SwipeQuery;
    insert(row: Record<string, unknown>): PromiseLike<{ data: unknown; error: SwipeDbError | null }>;
    delete(): SwipeQuery;
  };
}

export type SwipeGateResult<T> =
  | { ok: true; status: 200; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409 | 502; code: string; message: string };

function mapSwipeError(error: SwipeDbError, what: string): SwipeGateResult<never> {
  const message = error.message ?? `${what} failed`;
  // Unique violation on (user, deck, version, card): the design maps this
  // to the store's "already_answered" result.
  if (error.code === "23505") return { ok: false, status: 409, code: "already_answered", message };
  if (error.code === "42501") return { ok: false, status: 403, code: "not_allowed", message };
  if (error.code === "23514" || error.code === "23502" || error.code === "22023" || error.code === "23503") {
    return { ok: false, status: 400, code: "invalid_row", message };
  }
  return { ok: false, status: 502, code: "swipe_unavailable", message };
}

const DEMO_PREFIX = /^(demo|made[-_]?up|practice|fake|sample)([-_:]|$)/i;

/**
 * True when a deck row exists for the attachment owner id
 * "<deck_id>:<deck_version>" behind `db` (RLS scopes the read to the
 * owner). The attachment pipeline's swipe_decks owner check goes through
 * here so table access stays in this module (guard #185a). Fails closed:
 * a malformed owner id, any error, or the migration not being applied
 * reads as "no such owner".
 */
export async function swipeDeckExists(db: SwipeDb, ownerId: string): Promise<boolean> {
  const cut = ownerId.lastIndexOf(":");
  if (cut <= 0) return false;
  const deckId = ownerId.slice(0, cut);
  const deckVersion = ownerId.slice(cut + 1);
  if (!/^[0-9a-f]{64}$/.test(deckVersion)) return false;
  const found = await db
    .from("mogmine_swipe_decks")
    .select("deck_id")
    .eq("deck_id", deckId)
    .eq("deck_version", deckVersion)
    .maybeSingle();
  if (found.error) return false;
  return found.data !== null && found.data !== undefined;
}

/** The demo wall (design section 4): made-up decks and cards never reach the durable store. */
export function isDemoDeckId(deckId: string): boolean {
  return DEMO_PREFIX.test(deckId);
}
export function isDemoCardId(cardId: string): boolean {
  return /^demo([-_:]|$)/i.test(cardId);
}

export interface SwipeJudgmentInput {
  deck_id: string;
  deck_version: string;
  card_id: string;
  verdict: SwipeVerdict;
  reason?: string;
}

function fail(status: 400 | 404, code: string, message: string): SwipeGateResult<never> {
  return { ok: false, status, code, message };
}

/** Validate one judgment body. Pure: no table access. */
export function parseSwipeJudgmentInput(raw: unknown): SwipeGateResult<SwipeJudgmentInput> {
  if (!raw || typeof raw !== "object") return fail(400, "invalid", "Body must be a JSON object.");
  const obj = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const deck_id = text(obj.deck_id);
  const deck_version = text(obj.deck_version);
  const card_id = text(obj.card_id);
  const reason = text(obj.reason);
  if (!deck_id || !card_id) return fail(400, "invalid", "deck_id and card_id are required.");
  if (isDemoDeckId(deck_id)) return fail(400, "demo_deck", "Made-up decks are kept on the device, not in the durable store.");
  if (isDemoCardId(card_id)) return fail(400, "demo_card", "Made-up cards are kept on the device, not in the durable store.");
  if (!/^[0-9a-f]{64}$/.test(deck_version)) return fail(400, "invalid", "deck_version must be the deck's 64-character version hash.");
  if (typeof obj.verdict !== "string" || !(SWIPE_VERDICTS as readonly string[]).includes(obj.verdict)) {
    return fail(400, "invalid", `verdict must be one of ${SWIPE_VERDICTS.join("/")}.`);
  }
  const verdict = obj.verdict as SwipeVerdict;
  if (verdict === "something_here" && !reason) return fail(400, "invalid", "A 'something here' answer needs a reason.");
  if (!swipeReasonAllowed({ deck_id }, verdict, reason)) return fail(400, "invalid", "Only a 'something here' answer carries a reason, or a pass on a call deck with one of its listed reasons.");
  if (reason.length > SWIPE_REASON_MAX) return fail(400, "invalid", `Reason is longer than ${SWIPE_REASON_MAX} characters.`);
  return { ok: true, status: 200, value: { deck_id, deck_version, card_id, verdict, reason } };
}

/**
 * Save one judgment for the owner behind `db`. The card must already exist
 * in mogmine_swipe_cards for that exact deck version (design section 4,
 * layer 3): no card row, no judgment — demo and unseeded decks fail here
 * even if a body slips past the prefix checks.
 */
export async function saveSwipeJudgment(
  db: SwipeDb,
  userId: string,
  input: SwipeJudgmentInput,
): Promise<SwipeGateResult<{ saved: true }>> {
  const card = await db.from("mogmine_swipe_cards").select("card_id")
    .eq("deck_id", input.deck_id).eq("deck_version", input.deck_version).eq("card_id", input.card_id)
    .maybeSingle();
  if (card.error) return mapSwipeError(card.error, "swipe card lookup");
  if (card.data === null || card.data === undefined) {
    return fail(404, "card_not_found", "That card is not in the durable store for this deck version.");
  }
  const inserted = await db.from("mogmine_swipe_judgments").insert({
    user_id: userId,
    deck_id: input.deck_id,
    deck_version: input.deck_version,
    card_id: input.card_id,
    verdict: input.verdict,
    reason: input.reason ?? "",
  });
  if (inserted.error) return mapSwipeError(inserted.error, "swipe judgment insert");
  return { ok: true, status: 200, value: { saved: true } };
}

/** Take back one judgment (the store's undo): delete is the only mutation the schema grants. */
export async function deleteSwipeJudgment(
  db: SwipeDb,
  input: Pick<SwipeJudgmentInput, "deck_id" | "deck_version" | "card_id">,
): Promise<SwipeGateResult<{ deleted: true }>> {
  const removed = await db.from("mogmine_swipe_judgments").delete()
    .eq("deck_id", input.deck_id).eq("deck_version", input.deck_version).eq("card_id", input.card_id);
  if (removed.error) return mapSwipeError(removed.error, "swipe judgment delete");
  return { ok: true, status: 200, value: { deleted: true } };
}
