import { handleBriefingRequest } from "@/lib/agent/briefing-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleBriefingRequest(request);
}
