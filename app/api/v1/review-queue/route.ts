// RM-D5 / RM-K2: canonical, owner-scoped review queue read model.
// This endpoint intentionally returns queue metadata only; journal prose stays in the records API.
import { createSupabaseAdapter } from "@/lib/persistence/supabase-adapter";
import { createMemoryCandleStore } from "@/lib/persistence/local-adapter";
import { createJournalCommands } from "@/lib/commands/journal-commands";
import { buildScopedReviewQueue, parseAccountScopeParams, readAgentPracticeSession, rejectAgentScope, resolveAgentAccountScope } from "@/lib/agent/account-scope-params";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "@/lib/agent/server-auth";
import { agentError, agentOk } from "@/lib/agent/http";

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

    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method, path, status, outcome, recordType: "review_queue" });
    const scopeError = async (message: string, status?: 400 | 500) => respond(await rejectAgentScope(audit, message, status));
    const parsed = parseAccountScopeParams(new URL(request.url).searchParams);
    if (!parsed.ok) return scopeError(parsed.message);

    const adapter = createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() });
    const commands = createJournalCommands(adapter.repositories, auth.ctx.userId);
    const [accounts, pass] = await Promise.all([
      commands.list("accounts", { includeArchived: true, includeSamples: false }),
      readAgentPracticeSession(auth.ctx.db, auth.ctx.userId, parsed.value.practiceSessionId),
    ]);
    if (!accounts.ok) return scopeError("Something went wrong. Try again.", 500);
    if (!pass.ok) return scopeError(pass.message, pass.status);
    const scope = resolveAgentAccountScope(parsed.value, accounts.value, pass.value);
    if (!scope.ok) return scopeError(scope.message);
    const trades = await commands.list("trades", { includeArchived: false, includeSamples: false });
    if (!trades.ok) return scopeError("Something went wrong. Try again.", 500);
    const data = buildScopedReviewQueue(trades.value, accounts.value, scope.value, parsed.value.includeReplay);
    await audit(200, "ok");
    return respond(agentOk(data));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
