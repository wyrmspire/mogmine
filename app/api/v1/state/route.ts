import { NextResponse } from "next/server";
import { authenticateAgent, defaultAgentDeps, agentEnabled } from "@/lib/agent/server-auth";
import { buildMogMineStateSnapshot } from "@/lib/state-snapshot";
import { readArchiveStatus } from "@/lib/market-data/archive";
export const dynamic = "force-dynamic"; export const runtime = "nodejs";
export async function GET(request: Request) {
  const deps = defaultAgentDeps(); if (!deps || !agentEnabled(deps.env)) return NextResponse.json({ error: "The agent API is off on this deployment." }, { status: 503 });
  const auth = await authenticateAgent(request, deps); if (!auth.ok) return NextResponse.json({ error: "Not authorized." }, { status: auth.status });
  const ctx = auth.ctx; const archive = await readArchiveStatus();
  const owner = await deps.admin.auth.getUserById(ctx.userId).catch(() => ({ data: null, error: { message: "unavailable" } }));
  const email = owner.data?.user?.email ?? null;
  return NextResponse.json(buildMogMineStateSnapshot({ owner_user_id: ctx.userId, email, key: { token_id: ctx.tokenId, scopes: ctx.scopes }, archive: { state: archive.state, coveredSessions: archive.coveredSessions, newestBarIso: archive.newestBarIso } }), { headers: { "Cache-Control": "no-store" } });
}
