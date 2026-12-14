// docs/44: POST /api/v1/scenario/{id}/import. Body is one MogMech runner export envelope (docs/43);
// blind and sealed reveal land in separate rows, create-only and resumable. Pipeline: lib/agent/scenario.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleScenarioRequest } from "@/lib/agent/scenario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleScenarioRequest(request, "import", decodeRouteParam(id));
}
