// Server only. One swipe deck's saved answers for an agent key, in the shape scripts/swipe-judgments-export.mjs writes
// (the MogMech readers take either). Read only, as the key's owner, so RLS decides every row.
// The deck is swiped blind: until every card has an answer only the count is given, unless the caller asks for the
// answers so far with partial=1. That is for when the owner wants to see how his calls did before finishing.
import { agentFail, agentOk } from "./http.ts";
import type { AgentErrorCode } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";

interface ReadResult { data: unknown; error: { message?: string } | null }
interface ReadQuery extends PromiseLike<ReadResult> { eq(column: string, value: string): ReadQuery }
export interface SwipeAnswersDb { from(table: string): { select(columns: string): ReadQuery } }

export interface SwipeAnswer { deck_id: string; deck_version: string; card_id: string; verdict: string; reason: string; judged_at: string }
export interface SwipeAnswers {
  deck_id: string; deck_version: string; card_count: number; answered: number; finished: boolean;
  /** Null until the deck is finished, unless partial answers were asked for. */
  judgments: SwipeAnswer[] | null;
}
type Failure = { ok: false; status: number; code: AgentErrorCode; message: string };
export type SwipeAnswersResult = { ok: true; value: SwipeAnswers } | Failure;

const fail = (status: number, code: AgentErrorCode, message: string): Failure => ({ ok: false, status, code, message });
const UNREADABLE = fail(503, "unavailable", "The swipe deck could not be read. Try again.");

export async function readSwipeAnswers(db: SwipeAnswersDb, userId: string, deckId: string, version: string | null, partial = false): Promise<SwipeAnswersResult> {
  const mine = (table: string, columns: string) => db.from(table).select(columns).eq("user_id", userId).eq("deck_id", deckId);
  const decks = await mine("mogmine_swipe_decks", "deck_version,card_count");
  if (decks.error) return UNREADABLE;
  const matching = ((decks.data ?? []) as { deck_version: string; card_count: number }[]).filter((d) => !version || d.deck_version === version);
  if (matching.length === 0) return fail(404, "not_found", "No such swipe deck for this owner.");
  if (matching.length > 1) return fail(409, "conflict", `This deck has ${matching.length} versions. Send version: ${matching.map((d) => d.deck_version).join(", ")}`);
  const { deck_version, card_count } = matching[0];

  const [cards, judgments] = await Promise.all([
    mine("mogmine_swipe_cards", "card_id,card_order").eq("deck_version", deck_version),
    mine("mogmine_swipe_judgments", "deck_id,deck_version,card_id,verdict,reason,judged_at").eq("deck_version", deck_version),
  ]);
  if (cards.error || judgments.error) return UNREADABLE;
  const order = ((cards.data ?? []) as { card_id: string; card_order: number }[]).sort((a, b) => a.card_order - b.card_order);
  if (order.length !== card_count) return fail(409, "conflict", `This deck has ${order.length} of its ${card_count} cards stored; the seed did not finish.`);
  const byCard = new Map(((judgments.data ?? []) as SwipeAnswer[]).map((j) => [j.card_id, j]));
  const answers = order.flatMap((card) => byCard.get(card.card_id) ?? []);
  const finished = answers.length === card_count;
  return { ok: true, value: { deck_id: deckId, deck_version, card_count, answered: answers.length, finished, judgments: finished || partial ? answers : null } };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });

export async function handleSwipeAnswersRequest(request: Request, deps: AgentServerDeps | null = defaultAgentDeps()): Promise<Response> {
  if (!deps || !agentEnabled(deps.env)) return json(agentFail(503, "unavailable", "The agent API is off on this deployment.").body, 503);
  const auth = await authenticateAgent(request, deps);
  if (!auth.ok) return json(auth.body, auth.status, auth.headers);
  const { ctx } = auth;
  const url = new URL(request.url);
  const deckId = url.searchParams.get("deck_id")?.trim() ?? "";
  const version = url.searchParams.get("version")?.trim() || null;
  const partial = url.searchParams.get("partial") === "1";
  let read: SwipeAnswersResult;
  if (!deckId || (version && !/^[0-9a-f]{64}$/.test(version))) {
    read = fail(400, "invalid", "Send deck_id, and version only as its 64 hex characters.");
  } else {
    try {
      read = await readSwipeAnswers(ctx.db as unknown as SwipeAnswersDb, ctx.userId, deckId, version, partial);
    } catch {
      read = UNREADABLE;
    }
  }
  const status = read.ok ? 200 : read.status;
  await recordAgentUse(deps, ctx, { method: request.method, path: url.pathname, status, outcome: read.ok ? "ok" : read.code, recordType: "swipe_answers", recordId: deckId || undefined });
  return read.ok ? json(agentOk(read.value).body) : json(agentFail(read.status, read.code, read.message).body, read.status);
}
