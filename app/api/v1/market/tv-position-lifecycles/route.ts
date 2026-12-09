// The staged TradingView position events, folded into lifecycles by the pure reducer
// (lib/tv-positions/reduce.ts). Read-only: promotion into journal trades is a human/agent
// decision made through the trades collection, never here.
import { handleAgentRequest } from "@/lib/agent/handle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleAgentRequest(request, () => ({ kind: "tv_position_lifecycles" }));
}
