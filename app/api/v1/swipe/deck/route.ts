// GET /api/v1/swipe/deck — the signed-in owner's current swipe deck, with picture links and the answers saved so far.
// Reads run as the owner through a per-request client, like the judgments route beside it. `data` is null when no
// complete deck has been seeded. `?kind=place` reads the entry, stop and target decks and `?kind=manage` the ones he runs; without it, the yes/no kind.
import { callerSessionClient } from "@/lib/agent/server-auth";
import { readDeckKind, readSwipeDeck } from "@/lib/swipe/deck-read";
import type { SwipeReadDb } from "@/lib/swipe/deck-read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || null;
  const session = await callerSessionClient(token);
  if ("error" in session) return answer(401, { ok: false, error: { code: "unauthorized", message: "Sign in and send your session token." } });
  const read = await readSwipeDeck(session.client as unknown as SwipeReadDb, session.userId, readDeckKind(new URL(request.url).searchParams.get("kind")));
  if (!read.ok) return answer(503, { ok: false, error: { code: "swipe_unavailable", message: read.message } });
  return answer(200, { ok: true, data: read.value });
}
