import { createSupabaseAdapter } from "@/lib/persistence/supabase-adapter";
import { createMemoryCandleStore } from "@/lib/persistence/local-adapter";
import { createJournalCommands } from "@/lib/commands/journal-commands";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "@/lib/agent/server-auth";
import { agentError, agentOk } from "@/lib/agent/http";
import type { AgentErrorCode } from "@/lib/agent/http";
import { loadDiagnostics } from "@/lib/diagnostics/load";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function respond(response: { status: number; body: unknown; headers?: Record<string, string> }): Response {
  return Response.json(response.body, {
    status: response.status,
    headers: { ...(response.headers ?? {}), "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const deps = defaultAgentDeps();
  const method = "GET";
  const path = new URL(request.url).pathname.slice(0, 300);
  if (!deps || !agentEnabled(deps.env)) {
    return respond(agentError("unavailable", "The agent API is off on this deployment."));
  }

  try {
    const auth = await authenticateAgent(request, deps, sharedReadLimiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method, path, status: auth.status, outcome: auth.code });
      return respond(auth);
    }

    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method, path, status, outcome, recordType: "diagnostics" });
    
    const adapter = createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() });
    const commands = createJournalCommands(adapter.repositories, auth.ctx.userId);

    const loaded = await loadDiagnostics(auth.ctx.userId, commands);
    if (!loaded.ok) {
      await audit(500, loaded.error?.code ?? "internal");
      return respond(agentError((loaded.error?.code as AgentErrorCode | undefined) ?? "unknown", loaded.error?.message ?? "Failed to load diagnostics"));
    }

    await audit(200, "ok");
    return respond(agentOk(loaded.value));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
