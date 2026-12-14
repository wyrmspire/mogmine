// docs/44/45: GET /api/v1/scenario. The read-only agent inbox: imported
// scenarios awaiting judgment, identity + revision state only (read scope).
// Blind bodies come from GET /scenario/{id}; the seal opens solely through
// POST /scenario/{id}/reveal after a durable answer. Pipeline: lib/agent/scenario.ts.
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleScenarioRequest(request, "list", null);
}
