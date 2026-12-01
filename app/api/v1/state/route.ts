import { handleStateRequest } from "@/lib/agent/state";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleStateRequest(request);
}
