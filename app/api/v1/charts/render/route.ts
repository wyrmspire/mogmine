// RM-X4: POST /api/v1/charts/render. A chart document in, a portable SVG out (read scope, computed from archived candles only).
import { handleChartRenderRequest } from "@/lib/chart-svg/handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleChartRenderRequest(request);
}
