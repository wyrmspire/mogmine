// MM-W12 K: POST /api/v1/strategy-lab/skills/run (read scope; computes, writes nothing). Pipeline in lib/agent/strategy-lab-run.ts.
import { handleSkillsRunRequest } from "@/lib/agent/strategy-lab-run";
import { productionCandleLoader } from "@/lib/agent/production-candle-loader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleSkillsRunRequest(request, { loader: productionCandleLoader() });
}
