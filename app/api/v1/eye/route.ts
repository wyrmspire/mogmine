// docs/47: /api/v1/eye. GET lists items folded with his answers (the
// read-back agents learn from, read scope); POST submits a question
// (write scope). Pipeline: lib/agent/eye.ts.
import { handleEyeRequest } from "@/lib/agent/eye";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleEyeRequest(request, "list", null);
}

export async function POST(request: Request) {
  return handleEyeRequest(request, "submit", null);
}
