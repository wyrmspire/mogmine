// Forward-only, authenticated TradingView position-alert receiver. Pings land as staged
// `tv_position_events` observations; nothing here creates or modifies a trade.
import { handleTvPositionWebhook } from "@/lib/tv-positions/handler";
import { createTvPositionStore } from "@/lib/tv-positions/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    return await handleTvPositionWebhook(request, createTvPositionStore);
  } catch {
    return Response.json({ error: "Position event could not be stored" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
