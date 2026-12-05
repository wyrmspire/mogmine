// RM-X4: POST /api/v1/charts/render. A chart document in, a portable SVG out (read scope, computed from archived candles only).
// MM-W13 P1-3: with `save` (write scope) the SVG and its render manifest are stored as a private attachment on a record.
import { attachmentKit } from "@/lib/agent/attachment-route-kit";
import { saveChartAttachment } from "@/lib/agent/attachment-storage";
import { defaultAgentDeps } from "@/lib/agent/server-auth";
import { handleChartRenderRequest, type SaveChartInput, type SaveChartResult } from "@/lib/chart-svg/handler";
import { productionCandleLoader } from "@/lib/agent/production-candle-loader";
import { productionSettlementSource } from "@/lib/agent/production-settlement-source";
import { rasterizeChartSvg } from "@/lib/chart-svg/rasterize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function saveChart(input: SaveChartInput): Promise<SaveChartResult> {
  const deps = defaultAgentDeps();
  if (!deps) return { error: "unavailable", message: "Attachments are not configured." };
  const kit = attachmentKit(deps, input.ctx);
  const result = await saveChartAttachment({
    db: kit.db, objects: kit.objects, ownerExists: kit.ownerExists, userId: input.userId,
    owner_type: input.owner_type, owner_id: input.owner_id, svg: input.svg, manifest: input.manifest,
  });
  if (result.ok) return { attachment_id: result.attachment_id };
  return { error: result.code === "not_found" ? "not_found" : result.code === "invalid" ? "invalid" : "unavailable", message: result.message };
}

export async function POST(request: Request) {
  return handleChartRenderRequest(request, { saveChart, rasterize: rasterizeChartSvg, loader: productionCandleLoader(), settlementSource: productionSettlementSource() });
}
