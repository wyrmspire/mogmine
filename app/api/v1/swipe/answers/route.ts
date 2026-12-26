// GET /api/v1/swipe/answers?deck_id=…[&version=…] — how far one swipe deck has got, and its answers once it is finished.
// For an agent key with read scope; the deck and judgments routes beside it are for the signed-in owner.
import { handleSwipeAnswersRequest } from "@/lib/agent/swipe-answers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleSwipeAnswersRequest(request);
}
