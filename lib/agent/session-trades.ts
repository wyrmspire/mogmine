// Server only. Loads the owner's real trades for one session through JournalCommands (reads only) and hands them to the pure
// adapter. A failed read is returned as a failure; it is never turned into an empty session.
import type { AgentListFilters, JournalCommands } from "../commands/journal-commands.ts";
import { buildSessionTradeContext } from "../daily-flow/session-trades.ts";
import type { SessionTradeContext } from "../daily-flow/session-trades.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { sessionDate } from "../session.ts";
import type { AgentErrorCode } from "./http.ts";
import { readAgentPracticeSession, resolveAgentAccountScope } from "./account-scope-params.ts";

export type SessionTradeLoad =
  | { ok: true; value: SessionTradeContext }
  | { ok: false; code: AgentErrorCode; message: string };

export async function loadSessionTradeContext(input: {
  commands: JournalCommands; userId: string; atMs: number; practiceSessionId: string | null;
}): Promise<SessionTradeLoad> {
  const { commands, atMs } = input;
  const fail = (error: { code: AgentErrorCode; message: string }): SessionTradeLoad => ({ ok: false, code: error.code, message: error.message });
  const date = sessionDate(atMs);
  const pass = await readAgentPracticeSession(commands, input.userId, input.practiceSessionId);
  if (!pass.ok) return fail({ code: pass.status === 400 ? "invalid" : "unknown", message: pass.message });
  if (pass.value && pass.value.market_date !== date) {
    return fail({ code: "invalid", message: `The practice pass is for ${pass.value.market_date}, not the session ${date}.` });
  }
  const accounts = await commands.list("accounts", { includeArchived: true, includeSamples: false });
  if (!accounts.ok) return fail(accounts.error);
  const scope = resolveAgentAccountScope({
    workspace: pass.value ? null : "trading", accountId: null, accountIds: null,
    practiceSessionId: input.practiceSessionId, includeReplay: false,
  }, accounts.value, pass.value);
  if (!scope.ok) return fail({ code: scope.status === 400 ? "invalid" : "unknown", message: scope.message });
  // JournalCommands applies CME session-date semantics, including the previous evening's Globex trades.
  const filters: AgentListFilters = { session_date: date, ...(pass.value ? { account_id: pass.value.account_id } : {}) };
  const [trades, prefs] = await Promise.all([
    commands.listFiltered("trades", { includeArchived: false, includeSamples: true }, filters),
    commands.readSingleton("prefs"),
  ]);
  if (!trades.ok) return fail(trades.error);
  if (!prefs.ok) return fail(prefs.error);
  return { ok: true, value: buildSessionTradeContext({
    sessionDate: date, asOfMs: atMs, scope: scope.value, accounts: accounts.value, trades: trades.value,
    prefs: sanitizePrefs(prefs.value?.record ?? null),
  }) };
}
