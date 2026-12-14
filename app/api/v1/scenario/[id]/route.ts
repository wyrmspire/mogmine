// docs/44: GET /api/v1/scenario/{id}. The blind card only (read scope) — never outcome bytes;
// the seal opens solely through POST .../reveal after a durable answer. Pipeline: lib/agent/scenario.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "show", decodeRouteParam(id));
}
