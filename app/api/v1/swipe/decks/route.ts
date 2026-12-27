// POST /api/v1/swipe/decks — load one swipe deck with an agent key that has write scope. See lib/agent/swipe-decks.ts.
import { handleSwipeDeckLoad } from "@/lib/agent/swipe-decks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleSwipeDeckLoad(request);
}
