// docs/47: POST /api/v1/eye/{id}/revision. The submitting agent records
// what the software did about Chris's answer (write scope). The revision
// also surfaces on the item and in the What-changed story on /eye.
// Pipeline: lib/agent/eye.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleEyeRequest } from "@/lib/agent/eye";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleEyeRequest(request, "revise", decodeRouteParam(id));
}
