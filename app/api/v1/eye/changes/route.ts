// docs/47: /api/v1/eye/changes — the bulletin board. GET lists change
// notices (read scope); POST posts one (write scope), optionally linked
// to the eye item whose answer caused the change. Agents post changes
// here themselves; there is no GitHub webhook scraper. Pipeline:
// lib/agent/eye.ts.
import { handleEyeRequest } from "@/lib/agent/eye";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleEyeRequest(request, "changes", null);
}

export async function POST(request: Request) {
  return handleEyeRequest(request, "postChange", null);
}
