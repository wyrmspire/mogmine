// docs/44: GET /api/v1/scenario/{id}/record. The after-page read-back (read scope):
// call, corrections, and review folded oldest-first — his words only, never outcome
// bytes; the seal opens solely through POST .../reveal. Pipeline: lib/agent/scenario.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "record", decodeRouteParam(id));
}
