// W12 lane M: GET /api/v1/briefing handler (read scope, shared read limiter, owner-bound commands, audited).
import { createJournalCommands, type JournalCommands } from "../commands/journal-commands.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { readBriefing, type BriefingFilters } from "./briefing.ts";
import { agentError, agentFail, agentOk } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter, type AgentServerDeps } from "./server-auth.ts";

function respond(response: { status: number; body: unknown; headers?: Record<string, string> }): Response {
  return Response.json(response.body, { status: response.status, headers: { ...(response.headers ?? {}), "Cache-Control": "no-store" } });
}

const WORKSPACES = ["trading", "practice", "lab"];

/** `workspace`, `account_id`, `playbook_id`, `practice_session_id`; blank counts as absent. */
export function parseBriefingFilters(params: URLSearchParams): { ok: true; value: BriefingFilters } | { ok: false; message: string } {
  const read = (name: string) => params.get(name)?.trim() || undefined;
  const workspace = read("workspace");
  if (workspace && !WORKSPACES.includes(workspace)) return { ok: false, message: `workspace must be one of ${WORKSPACES.join(", ")}.` };
  const value: BriefingFilters = {};
  if (workspace) value.workspace = workspace;
  for (const name of ["account_id", "playbook_id", "practice_session_id"] as const) {
    const item = read(name);
    if (item) value[name] = item.slice(0, 200);
  }
  return { ok: true, value };
}

export async function handleBriefingRequest(
  request: Request, options: { deps?: AgentServerDeps | null; commands?: JournalCommands; nowMs?: number } = {},
): Promise<Response> {
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) return respond(agentError("unavailable", "The agent API is off on this deployment."));
  const method = request.method;
  const path = new URL(request.url).pathname.slice(0, 300);
  try {
    const auth = await authenticateAgent(request, deps, sharedReadLimiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method, path, status: auth.status, outcome: auth.code });
      return respond(auth);
    }
    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method, path, status, outcome, recordType: "briefing" });
    const filters = parseBriefingFilters(new URL(request.url).searchParams);
    if (!filters.ok) {
      await audit(400, "invalid");
      return respond(agentFail(400, "invalid", filters.message));
    }
    const commands = options.commands ?? createJournalCommands(
      createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() }).repositories, auth.ctx.userId,
    );
    const briefing = await readBriefing(commands, options.nowMs ?? deps.now(), filters.value);
    await audit(200, "ok");
    return respond(agentOk(briefing));
  } catch {
    return respond(agentError("unknown", "The briefing could not be assembled. Try again."));
  }
}
