// RM-C4: GET /api/v1/session?date=YYYY-MM-DD&account_id=... (read scope).
// Canonical session read model ("ask MogMine about Tuesday"); pipeline in lib/agent/session.ts.
import { handleAgentSessionRoute } from "@/lib/agent/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleAgentSessionRoute(request);
}
