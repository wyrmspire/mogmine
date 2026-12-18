// docs/47: GET /api/v1/eye/{id}. One item folded with his answer and every
// agent revision (read scope). Pipeline: lib/agent/eye.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleEyeRequest } from "@/lib/agent/eye";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleEyeRequest(request, "show", decodeRouteParam(id));
}
