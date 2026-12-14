// docs/44: POST /api/v1/scenario/{id}/note. Append an attributed agent research
// idea beside the record (write scope). Pinned to the gate answer and seal; a
// second note by the same author corrects the first. Pipeline: lib/agent/scenario.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "note", decodeRouteParam(id));
}
