// Server only. Loads one swipe deck with an agent key, so nobody needs the database's master key to do it.
// Every row is written as the key's owner, so RLS decides. The same body is sent twice: first without attachments, which
// registers the deck so its pictures can be uploaded; then with them, which stores every card in one insert, all or none.
// Safe to repeat. A deck is never changed: any edit makes a new version.
import { checkNoLeaks, checkStory, computeDeckVersion, SWIPE_VERDICTS } from "../swipe-deck-import.ts";
import type { SwipeDeckImportCard, SwipeDeckImportManifest } from "../swipe-deck-import.ts";
import { isDemoCardId, isDemoDeckId } from "../swipe/server.ts";
import { attachmentDbFrom } from "./attachment-storage.ts";
import { agentFail, agentOk } from "./http.ts";
import type { AgentErrorCode } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";

interface DbResult { data: unknown; error: { code?: string; message?: string } | null }
interface DbQuery extends PromiseLike<DbResult> { eq(column: string, value: string): DbQuery }
export interface SwipeDecksDb { from(table: string): { select(columns: string): DbQuery; insert(rows: unknown): PromiseLike<DbResult> } }

export interface CardPictures { attachment_id: string; wide_attachment_id: string | null }
export interface DeckLoad { deck: SwipeDeckImportManifest; pictures: Map<string, CardPictures> | null }
export interface DeckLoaded { deck_id: string; deck_version: string; card_count: number; status: "registered" | "ready" }
type Failure = { ok: false; status: number; code: AgentErrorCode; message: string };

export const MAX_CARDS = 500;
const SHA = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (status: number, code: AgentErrorCode, message: string): Failure => ({ ok: false, status, code, message });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function text(value: unknown, max: number, name: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${name} must be 1 to ${max} characters.`);
  return value;
}

function parseCard(raw: unknown, i: number): SwipeDeckImportCard {
  if (!isObject(raw)) throw new Error(`Card ${i + 1} must be an object.`);
  const card_id = text(raw.card_id, 120, `Card ${i + 1}: card_id`), at = `Card '${card_id}'`;
  if (isDemoCardId(card_id)) throw new Error(`${at} is a made-up card.`);
  checkNoLeaks(raw, `card '${card_id}'`);
  const story = raw.story ?? null, session_date = raw.session_date ?? null;
  if (story !== null) { text(story, 2000, `${at}: story`); checkStory(raw); }
  if (session_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(session_date))) throw new Error(`${at}: session_date must be YYYY-MM-DD.`);
  const size = raw.picture_byte_size;
  if (!SHA.test(String(raw.picture_sha256))) throw new Error(`${at}: picture_sha256 must be 64 hex characters.`);
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > 5 * 1024 * 1024) throw new Error(`${at}: picture_byte_size must be 1 byte to 5 MB.`);
  const wide = raw.wide_picture_sha256;
  if (wide !== undefined && !SHA.test(String(wide))) throw new Error(`${at}: wide_picture_sha256 must be 64 hex characters.`);
  return {
    card_id, caption: text(raw.caption, 500, `${at}: caption`), session_date: session_date as string | null, story: story as string | null,
    picture_file: text(raw.picture_file, 255, `${at}: picture_file`), picture_sha256: raw.picture_sha256 as string, picture_byte_size: size,
    ...(wide !== undefined ? { wide_picture_sha256: wide as string } : {}),
  };
}

/** Throws a plain sentence for anything the deck contract does not allow. */
export function parseDeckLoad(body: unknown): DeckLoad {
  if (!isObject(body)) throw new Error("Body must be a JSON object.");
  const deck_id = text(body.deck_id, 120, "deck_id"), question = text(body.question, 1000, "question");
  if (isDemoDeckId(deck_id)) throw new Error(`'${deck_id}' is a made-up deck.`);
  if (body.deck_kind !== "swipe") throw new Error("deck_kind must be 'swipe'.");
  if (JSON.stringify(body.verdicts) !== JSON.stringify(SWIPE_VERDICTS)) throw new Error(`verdicts must be exactly ${SWIPE_VERDICTS.join(", ")}.`);
  if (body.reason_required_on !== "something_here") throw new Error("reason_required_on must be 'something_here'.");
  if (!Array.isArray(body.cards) || body.cards.length === 0 || body.cards.length > MAX_CARDS) throw new Error(`cards must hold 1 to ${MAX_CARDS} cards.`);
  const cards = body.cards.map(parseCard);
  if (new Set(cards.map((c) => c.card_id)).size !== cards.length) throw new Error("Two cards share a card_id.");
  const base = { deck_id, deck_kind: "swipe", question, verdicts: [...SWIPE_VERDICTS], reason_required_on: "something_here", cards };
  const deck = { ...base, deck_version: computeDeckVersion(base) };
  if (body.deck_version !== undefined && body.deck_version !== deck.deck_version) throw new Error("deck_version does not match the cards sent.");
  if (body.attachments === undefined) return { deck, pictures: null };

  if (!isObject(body.attachments)) throw new Error("attachments must map each card_id to its attachment_id.");
  const sent = body.attachments, pictures = new Map<string, CardPictures>();
  for (const card of cards) {
    const own = Object.hasOwn(sent, card.card_id) ? sent[card.card_id] : null;
    const id = isObject(own) ? own.attachment_id : null, wide = (isObject(own) ? own.wide_attachment_id : null) ?? null;
    if (!UUID.test(String(id))) throw new Error(`Card '${card.card_id}' has no attachment_id.`);
    if (card.wide_picture_sha256 ? !UUID.test(String(wide)) : wide !== null) throw new Error(`Card '${card.card_id}': wide_attachment_id must match whether it has a zoomed-out picture.`);
    pictures.set(card.card_id, { attachment_id: String(id).toLowerCase(), wide_attachment_id: wide === null ? null : String(wide).toLowerCase() });
  }
  if (Object.keys(sent).length !== cards.length) throw new Error("attachments names a card that is not in the deck.");
  return { deck, pictures };
}

export async function loadSwipeDeck(db: SwipeDecksDb, userId: string, { deck, pictures }: DeckLoad): Promise<{ ok: true; value: DeckLoaded } | Failure> {
  const { deck_id, deck_version, cards } = deck;
  const unreadable = fail(503, "unavailable", "The deck could not be saved. Send it again.");
  const refused = (error: NonNullable<DbResult["error"]>) =>
    error.code?.startsWith("23") ? fail(422, "invalid", "The database refused the deck: a value is outside its limits.") : unreadable;
  const mine = (table: string, columns: string) => db.from(table).select(columns).eq("user_id", userId).eq("deck_id", deck_id).eq("deck_version", deck_version);
  const done = (status: DeckLoaded["status"]) => ({ ok: true as const, value: { deck_id, deck_version, card_count: cards.length, status } });
  const stored = async () => {
    const found = await mine("mogmine_swipe_cards", "card_id");
    return found.error ? null : ((found.data ?? []) as unknown[]).length;
  };

  if (!pictures) {
    const made = await db.from("mogmine_swipe_decks").insert({
      user_id: userId, deck_id, deck_version, deck_kind: deck.deck_kind, question: deck.question, verdicts: deck.verdicts,
      reason_required_on: deck.reason_required_on, card_count: cards.length,
    });
    if (made.error && made.error.code !== "23505") return refused(made.error);
    const count = await stored();
    return count === null ? unreadable : done(count === cards.length ? "ready" : "registered");
  }

  const registered = await mine("mogmine_swipe_decks", "deck_id");
  if (registered.error) return unreadable;
  if (((registered.data ?? []) as unknown[]).length === 0) return fail(404, "not_found", "Send the deck without attachments first.");
  const count = await stored();
  if (count === null) return unreadable;
  if (count === cards.length) return done("ready");

  // A card may only show a picture that was uploaded for this very deck version.
  const uploads = await attachmentDbFrom(db).listByOwner("swipe_decks", `${deck_id}:${deck_version}`);
  if (uploads.error) return unreadable;
  const uploaded = new Set((uploads.data ?? []).map((row) => row.id));
  const missing = cards.filter((c) => { const p = pictures.get(c.card_id)!; return !uploaded.has(p.attachment_id) || (p.wide_attachment_id !== null && !uploaded.has(p.wide_attachment_id)); });
  if (missing.length) return fail(409, "conflict", `${missing.length} of ${cards.length} cards have a picture that is not uploaded to this deck, first '${missing[0].card_id}'.`);

  const saved = await db.from("mogmine_swipe_cards").insert(cards.map((c, card_order) => ({
    user_id: userId, deck_id, deck_version, card_id: c.card_id, card_order, caption: c.caption, session_date: c.session_date, story: c.story,
    picture_file: c.picture_file, picture_sha256: c.picture_sha256, picture_byte_size: c.picture_byte_size, ...pictures.get(c.card_id)!,
  })));
  if (saved.error && !(saved.error.code === "23505" && await stored() === cards.length)) return refused(saved.error);
  return done("ready");
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });

export async function handleSwipeDeckLoad(request: Request, deps: AgentServerDeps | null = defaultAgentDeps()): Promise<Response> {
  if (!deps || !agentEnabled(deps.env)) return json(agentFail(503, "unavailable", "The agent API is off on this deployment.").body, 503);
  const auth = await authenticateAgent(request, deps, sharedWriteLimiter);
  if (!auth.ok) return json(auth.body, auth.status, auth.headers);
  const { ctx } = auth;
  let result: Awaited<ReturnType<typeof loadSwipeDeck>>, deckId: string | undefined;
  try {
    const load = parseDeckLoad(await request.json().catch(() => null));
    deckId = load.deck.deck_id;
    result = await loadSwipeDeck(ctx.db as unknown as SwipeDecksDb, ctx.userId, load).catch(() => fail(503, "unavailable", "The deck could not be saved. Send it again."));
  } catch (error) {
    result = fail(422, "invalid", (error as Error).message);
  }
  await recordAgentUse(deps, ctx, { method: "POST", path: "/api/v1/swipe/decks", status: result.ok ? 200 : result.status, outcome: result.ok ? "ok" : result.code, recordType: "swipe_deck", recordId: deckId });
  return result.ok ? json(agentOk(result.value).body) : json(agentFail(result.status, result.code, result.message).body, result.status);
}
