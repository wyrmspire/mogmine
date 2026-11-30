// W10 integration: which Practice pass a new trade is recorded to. A Practice account alone is not enough: every
// practice trade belongs to one historical pass (docs/30 §3.4), so reps, plans and reviews stay per pass.
import type { TradingAccount } from "./accounts.ts";
import { canResumePracticeSession, practiceSessionMatchesAccount, type PracticeSession } from "./practice-sessions.ts";
import type { Prefs } from "./prefs-sanitize.ts";
import { resolveActiveWriteAccount, type WorkspaceId } from "./workspace-state.ts";

/** The pass new trades record to: the resumed pass of the active Practice write account, or null. */
export function recordingPass(
  workspace: WorkspaceId,
  prefs: Pick<Prefs, "writeAccountByWorkspace" | "workspaceResume">,
  accounts: readonly TradingAccount[],
  sessions: readonly PracticeSession[],
): PracticeSession | null {
  if (workspace !== "practice") return null;
  const account = resolveActiveWriteAccount("practice", prefs.writeAccountByWorkspace, accounts);
  const id = prefs.workspaceResume?.practice.sessionId;
  if (!account || !id) return null;
  const session = sessions.find((item) => item.id === id);
  return session && practiceSessionMatchesAccount(session, account) && canResumePracticeSession(session) ? session : null;
}

/** The pass's trade list with one more trade, without duplicates. */
export function withLinkedTrade(session: PracticeSession, tradeId: string): string[] {
  return session.trade_ids.includes(tradeId) ? [...session.trade_ids] : [...session.trade_ids, tradeId];
}

/** Where a new plan belongs (W10-B6 scope): the workspace's write account, and the resumed pass in Practice. */
export function newPlanScope(
  workspace: WorkspaceId,
  prefs: Pick<Prefs, "writeAccountByWorkspace" | "workspaceResume">,
  accounts: readonly TradingAccount[],
  sessions: readonly PracticeSession[],
): { account_id?: string; practice_session_id?: string; pass: PracticeSession | null } {
  if (workspace === "lab") return { pass: null };
  const account = resolveActiveWriteAccount(workspace, prefs.writeAccountByWorkspace, accounts);
  const pass = recordingPass(workspace, prefs, accounts, sessions);
  return {
    ...(account ? { account_id: account.id } : {}),
    ...(pass ? { practice_session_id: pass.id } : {}),
    pass,
  };
}
