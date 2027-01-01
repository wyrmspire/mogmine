// docs/47: POST /api/v1/eye/{id}/retire. An authorized builder retires a
// superseded question, naming what replaces it; the item and its answer
// history stay stored, it just leaves the queue. Pipeline: lib/agent/eye.ts.
import { decodeRouteParam } from "@/lib/agent/http";
import { handleEyeRequest } from "@/lib/agent/eye";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handleEyeRequest(request, "retire", decodeRouteParam(id));
}
