// Bounded agent-triggered market archive fill. POST authentication requires the write scope.
import { handleMarketTopUpRequest } from "@/lib/agent/market-topup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleMarketTopUpRequest(request);
}
