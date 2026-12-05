// Server-only owner State aggregate. Repository reads run through JournalCommands bound to the authenticated owner.
import { pnlCents } from "../accounts.ts";
import { archiveWarningSignals } from "../attention-counts.ts";
import { createJournalCommands, type JournalCommands } from "../commands/journal-commands.ts";
import { loadDiagnostics } from "../diagnostics/load.ts";
import { readArchiveStatus, type ArchiveStatus } from "../market-data/archive.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { buildMogMineStateSnapshot, type MogMineStateSnapshot } from "../state-snapshot.ts";
import { agentFail, agentOk } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, type AgentServerDeps } from "./server-auth.ts";

export interface StateReadOptions {
  deps?: AgentServerDeps | null;
  commands?: JournalCommands;
  archiveStatus?: ArchiveStatus | null;
  ownerEmail?: string | null;
  nowMs?: number;
}

type Result<T> = { ok: true; value: T } | { ok: false };
const valueOf = <T>(result: Result<T>): T | undefined => result.ok ? result.value : undefined;

export async function readOwnerState(input: {
  ownerId: string;
  tokenId: string;
  scopes: readonly string[];
  email?: string | null;
  commands: JournalCommands;
  archiveStatus?: ArchiveStatus | null;
  nowMs?: number;
}): Promise<MogMineStateSnapshot> {
  const [accounts, trades, plans, reviews, passes, projects, prefs, memories] = await Promise.all([
    input.commands.list("accounts", { includeArchived: true, includeSamples: false }),
    input.commands.list("trades", { includeArchived: false, includeSamples: false }),
    input.commands.list("plans", { includeArchived: true, includeSamples: false }),
    input.commands.list("daily_reviews", { includeArchived: false, includeSamples: false }),
    input.commands.list("practice_sessions", { includeArchived: true, includeSamples: false }),
    input.commands.list("lab_projects", { includeArchived: true, includeSamples: false }),
    input.commands.readSingleton("prefs"),
    input.commands.list("memories", { includeArchived: true, includeSamples: false }),
  ]);
  // System warnings for the attention counts: the archive signals plus every diagnostics check at
  // warn/fail (the standing scope.write-target-environment WARN is one). Diagnostics is best-effort —
  // if it cannot load, the archive signals still stand on their own.
  let systemWarnings = archiveWarningSignals(input.archiveStatus ?? undefined).length;
  try {
    const diagnostics = await loadDiagnostics(input.ownerId, input.commands);
    if (diagnostics.ok && diagnostics.value) {
      systemWarnings += diagnostics.value.checks.filter((check) => check.status === "warn" || check.status === "fail").length;
    }
  } catch { /* archive signals only */ }
  const tradeRows = valueOf(trades);
  const preference = valueOf(prefs)?.record ?? null;
  const archive = input.archiveStatus;
  return buildMogMineStateSnapshot({
    owner_user_id: input.ownerId,
    email: input.email,
    key: { token_id: input.tokenId, scopes: input.scopes },
    nowMs: input.nowMs,
    accounts: valueOf(accounts),
    trades: tradeRows?.map((trade) => ({ ...trade, pnl_cents: pnlCents(trade) })),
    plans: valueOf(plans),
    reviews: valueOf(reviews),
    practice_sessions: valueOf(passes),
    lab_projects: valueOf(projects),
    memories: valueOf(memories),
    attention_warnings: systemWarnings,
    prefs: preference,
    archive: archive ? { state: archive.state, coveredSessions: archive.coveredSessions, newestBarIso: archive.newestBarIso } : null,
  });
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

export async function handleStateRequest(request: Request, options: StateReadOptions = {}): Promise<Response> {
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) return json(agentFail(503, "unavailable", "The agent API is off on this deployment.").body, 503);
  const auth = await authenticateAgent(request, deps);
  if (!auth.ok) return json(auth.body, auth.status, auth.headers);
  const { ctx } = auth;
  try {
    const commands = options.commands ?? createJournalCommands(
      createSupabaseAdapter({ client: ctx.db, candles: createMemoryCandleStore() }).repositories,
      ctx.userId,
    );
    const [owner, archive] = await Promise.all([
      options.ownerEmail !== undefined
        ? Promise.resolve({ email: options.ownerEmail })
        : Promise.resolve(deps.admin.auth.admin.getUserById(ctx.userId)).then((result) => ({ email: result.data?.user?.email ?? null })).catch(() => ({ email: null })),
      options.archiveStatus !== undefined ? Promise.resolve(options.archiveStatus) : readArchiveStatus("MES=F", options.nowMs ?? deps.now()),
    ]);
    const snapshot = await readOwnerState({ ownerId: ctx.userId, tokenId: ctx.tokenId, scopes: ctx.scopes, email: owner.email, commands, archiveStatus: archive, nowMs: options.nowMs ?? deps.now() });
    await recordAgentUse(deps, ctx, { method: request.method, path: new URL(request.url).pathname, status: 200, outcome: "ok", recordType: "state" });
    return json(agentOk(snapshot).body);
  } catch {
    await recordAgentUse(deps, ctx, { method: request.method, path: new URL(request.url).pathname, status: 500, outcome: "unknown", recordType: "state" });
    return json(agentFail(500, "unknown", "State could not be assembled. Try again.").body, 500);
  }
}
