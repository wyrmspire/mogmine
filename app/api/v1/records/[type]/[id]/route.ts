// #185a: read, update and delete one record. `id` is URL-decoded once (ids may contain `:`, e.g. `seed:cut`).
import { handleAgentRequest } from "@/lib/agent/handle";
import { productionCandleLoader } from "@/lib/agent/production-candle-loader";
import { decodeRouteParam, isCollectionKey, parseIncludeDerived } from "@/lib/agent/http";
import { parseIncludeExcursions } from "@/lib/agent/trade-excursions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ type: string; id: string }> };

async function target(ctx: Ctx) {
  const { type, id } = await ctx.params;
  return { type, id: decodeRouteParam(id) };
}

export async function GET(request: Request, ctx: Ctx) {
  const { type, id } = await target(ctx);
  return handleAgentRequest(request, (url) => (
    isCollectionKey(type) && id !== null
      ? {
        kind: "read",
        type,
        id,
        includeDerived: parseIncludeDerived(url.searchParams),
        includeExcursions: parseIncludeExcursions(url.searchParams),
      }
      : null
  ), { candleLoader: productionCandleLoader() });
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { type, id } = await target(ctx);
  return handleAgentRequest(request, (_url, body) => (isCollectionKey(type) && id !== null ? { kind: "update", type, id, body } : null));
}

export async function DELETE(request: Request, ctx: Ctx) {
  const { type, id } = await target(ctx);
  return handleAgentRequest(request, () => (isCollectionKey(type) && id !== null ? { kind: "remove", type, id } : null));
}
