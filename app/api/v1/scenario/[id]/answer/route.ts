// docs/44: POST /api/v1/scenario/{id}/answer. Append a hash-chained response revision (write scope).
// A correction is a new revision naming correctsRevision; the original stays. Pipeline: lib/agent/scenario.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "answer", decodeRouteParam(id));
}
