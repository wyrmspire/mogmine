// docs/44: POST /api/v1/scenario/{id}/reveal. Open the sealed outcome (write scope; POST because it
// writes the reveal log). Refused 403 answer_required until a durable response revision exists (docs/43).
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "reveal", decodeRouteParam(id));
}
