import { accountEnvironment, type AccountEnvironment, type TradingAccount } from "../accounts.ts";
import { filterToAccountView, type AccountView } from "../account-view.ts";
import { practiceSessionMatchesAccount, sanitizePracticeSession, type PracticeSession } from "../practice-sessions.ts";
import { selectReviewQueue } from "../review-queue.ts";
import { sessionDate } from "../session.ts";
import type { TradeRecord } from "../trades.ts";
import type { PlanningSession } from "../plans.ts";
import type { DailyReview } from "../daily-review.ts";
import type { DiscretionCall } from "../calls.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { agentFail, isSessionDate, type AgentResponse } from "./http.ts";

interface AccountScopeParams {
  workspace: AccountEnvironment | null;
  accountId: string | null;
  accountIds: readonly string[] | null;
  practiceSessionId: string | null;
  includeReplay: boolean;
}

type ScopeResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 500; message: string };
const invalid = (message: string): ScopeResult<never> => ({ ok: false, status: 400, message });
const validId = (id: string) => id.length > 0 && id.length <= 200 && !/[\u0000-\u001f\u007f]/.test(id);

export function resolveAgentSessionDate(rawDate: string | null | undefined, nowMs: number, marketDate?: string): ScopeResult<string> {
  const date = rawDate == null ? marketDate ?? sessionDate(nowMs) : rawDate.trim();
  if (!isSessionDate(date)) return invalid("date must be a real date as YYYY-MM-DD, such as 2026-11-24.");
  if (marketDate && date !== marketDate) return invalid("date must match the PracticeSession market date.");
  return { ok: true, value: date };
}

export async function rejectAgentScope(audit: (status: number, outcome: string) => Promise<unknown>, message: string,
  status: 400 | 500 = 400): Promise<AgentResponse> {
  const code = status === 400 ? "invalid" : "unknown";
  await audit(status, code);
  return agentFail(status, code, message);
}

export function parseAccountScopeParams(query: URLSearchParams): ScopeResult<AccountScopeParams> {
  for (const key of ["workspace", "account_id", "practice_session_id", "include_replay"]) {
    if (query.getAll(key).length > 1) return invalid(`${key} may only be supplied once.`);
  }
  const workspace = query.get("workspace");
  const accountId = query.get("account_id")?.trim() ?? null;
  const ids = query.getAll("account_ids").flatMap((part) => part.split(",").map((id) => id.trim()));
  const practiceSessionId = query.get("practice_session_id")?.trim() ?? null;
  const includeReplay = query.get("include_replay");
  if (workspace !== null && workspace !== "trading" && workspace !== "practice") return invalid("workspace must be trading or practice.");
  if (accountId !== null && (!validId(accountId) || ids.length)) return invalid("Supply either account_id or account_ids with valid IDs.");
  if (ids.length > 50 || ids.some((id) => !validId(id))) return invalid("account_ids must contain 1 to 50 valid IDs.");
  if (practiceSessionId !== null && (!validId(practiceSessionId) || workspace === "trading")) {
    return invalid("practice_session_id requires a valid ID and is only available in Practice.");
  }
  if (includeReplay !== null && includeReplay !== "true" && includeReplay !== "false") return invalid("include_replay must be true or false.");
  return { ok: true, value: { workspace, accountId, accountIds: ids.length ? [...new Set(ids)] : null,
    practiceSessionId, includeReplay: includeReplay === "true" } };
}

export interface AppliedAccountScope {
  workspace: AccountEnvironment | null;
  account_ids: readonly string[];
  practice_session_id: string | null;
  market_date: string | null;
  includes_unassigned: boolean;
  source: "default" | "explicit" | "include_replay";
}

export interface ResolvedAgentAccountScope {
  applied: AppliedAccountScope;
  view: AccountView;
  practiceSession: PracticeSession | null;
  includeLegacyContext: boolean;
}

/** Read one owned pass through the command layer (owner-scoped, RLS-backed); never the table directly (#185a). */
export async function readAgentPracticeSession(
  commands: Pick<JournalCommands, "read">, userId: string, id: string | null,
): Promise<ScopeResult<PracticeSession | null>> {
  if (id === null) return { ok: true, value: null };
  const stored = await commands.read("practice_sessions", id);
  if (!stored.ok) {
    return stored.error.code === "not_found" ? invalid("Unknown practice_session_id.") : { ok: false, status: 500, message: "Could not read the PracticeSession." };
  }
  const session = sanitizePracticeSession(stored.value.record);
  return session?.id === id && session.user_id === userId
    ? { ok: true, value: session }
    : invalid("Unknown practice_session_id.");
}

export function resolveAgentAccountScope(
  params: AccountScopeParams, accounts: readonly TradingAccount[], session: PracticeSession | null = null,
): ScopeResult<ResolvedAgentAccountScope> {
  const requestedIds = params.accountId ? [params.accountId] : params.accountIds;
  const byId = new Map(accounts.map((account) => [account.id, account]));
  if (requestedIds?.some((id) => !byId.has(id))) return invalid("The scope contains an unknown account ID.");
  const workspace = params.workspace ?? (params.practiceSessionId ? "practice" : null);
  if (workspace && requestedIds?.some((id) => accountEnvironment(byId.get(id)) !== workspace)) {
    return invalid("Every requested account must belong to the requested workspace.");
  }
  if (params.practiceSessionId) {
    const campaign = session && byId.get(session.account_id);
    if (!session || session.id !== params.practiceSessionId || !campaign || !practiceSessionMatchesAccount(session, campaign)
      || requestedIds?.some((id) => id !== campaign.id)) return invalid("The PracticeSession does not match the requested account scope.");
  }

  const source = workspace || requestedIds ? "explicit" : params.includeReplay ? "include_replay" : "default";
  const practiceSession = params.practiceSessionId ? session : null;
  const selectedIds = practiceSession ? [practiceSession.account_id] : requestedIds;
  const preset = workspace ?? (source === "default" ? "trading" : null);
  const accountIds = selectedIds ?? accounts.filter((account) => !preset || accountEnvironment(account) === preset).map((account) => account.id);
  const environments = new Set(accountIds.map((id) => accountEnvironment(byId.get(id))));
  const appliedWorkspace = preset ?? (selectedIds && environments.size === 1 ? environments.values().next().value ?? null : null);
  const includesUnassigned = !selectedIds && workspace !== "practice";
  return { ok: true, value: { applied: { workspace: appliedWorkspace, account_ids: accountIds,
    practice_session_id: practiceSession?.id ?? null, market_date: practiceSession?.market_date ?? null,
    includes_unassigned: includesUnassigned, source },
    practiceSession, view: selectedIds ?? (preset === "trading" ? "real" : preset ?? "all"),
    includeLegacyContext: workspace === null && params.accountIds === null && appliedWorkspace === "trading" } };
}

// B5 keeps reverse pointers on the session. Prefer an explicit row link when both representations exist.
type ScopeLinked = { id: string; account_id?: string | null; practice_session_id?: string | null };
function matchesPracticeLink(row: ScopeLinked, session: PracticeSession, linkedIds: ReadonlySet<string>): boolean {
  return (row.account_id == null || row.account_id === session.account_id)
    && (row.practice_session_id == null ? linkedIds.has(row.id) : row.practice_session_id === session.id);
}

export function filterAgentTrades<T extends TradeRecord & ScopeLinked>(
  trades: readonly T[], accounts: readonly TradingAccount[], scope: ResolvedAgentAccountScope,
): T[] {
  const session = scope.practiceSession;
  const visible = filterToAccountView(trades, accounts, scope.view);
  if (session) {
    const linkedIds = new Set(session.trade_ids);
    return visible.filter((trade) => sessionDate(trade.entry_time) === session.market_date && matchesPracticeLink(trade, session, linkedIds));
  }
  const ids = new Set(scope.applied.account_ids);
  const trading = new Set(accounts.filter((account) => accountEnvironment(account) === "trading").map((account) => account.id));
  return visible.filter((trade) => trade.account_id == null ? scope.applied.includes_unassigned && trade.practice_session_id == null
    : ids.has(trade.account_id) && (trade.practice_session_id == null || !trading.has(trade.account_id)));
}

export function filterAgentSessionRecords(input: {
  scope: ResolvedAgentAccountScope;
  date: string;
  accounts: readonly TradingAccount[];
  plans: readonly (PlanningSession & ScopeLinked)[];
  dailyReviews: readonly (DailyReview & ScopeLinked)[];
  calls: readonly (DiscretionCall & ScopeLinked)[];
  trades: readonly (TradeRecord & ScopeLinked)[];
}) {
  const { scope, date } = input;
  const pass = scope.practiceSession;
  const ids = new Set(scope.applied.account_ids);
  const accounts = new Map(input.accounts.map((account) => [account.id, account]));
  const environment = (row: ScopeLinked) => row.account_id == null ? "trading" : accountEnvironment(accounts.get(row.account_id));
  const matchesRecord = (row: ScopeLinked, linkedId?: string | null) => pass
    ? matchesPracticeLink(row, pass, new Set(linkedId ? [linkedId] : []))
    : (row.account_id == null ? scope.includeLegacyContext : ids.has(row.account_id))
      && (row.practice_session_id == null || environment(row) === "practice");
  const plans = input.plans.filter((plan) => plan.session_date === date && !plan.archived && matchesRecord(plan, pass?.plan_id));
  const reviews = input.dailyReviews.filter((review) => review.session_date === date && matchesRecord(review, pass?.review_id));
  const singleAccount = typeof scope.view !== "string" && scope.view.length === 1 ? scope.view[0] : null;
  const dailyReview = pass ? reviews.find((row) => row.id === pass.review_id) ?? reviews[0] ?? null
    : reviews.find((row) => row.account_id === singleAccount) ?? reviews.find((row) => row.account_id == null) ?? null;
  const byTradeId = new Map(input.trades.map((trade) => [trade.id, trade]));
  const byPlanId = new Map(plans.map((plan) => [plan.id, plan]));
  const linkedCalls = new Set(pass?.call_ids);
  const calls = input.calls.filter((call) => {
    if (pass && ((call.account_id != null && call.account_id !== pass.account_id)
      || (call.practice_session_id != null && call.practice_session_id !== pass.id))) return false;
    const { trade_id: tradeId, plan_session_id: planId } = call;
    if (tradeId !== null || planId !== null) {
      const parent = tradeId !== null ? byTradeId.get(tradeId) : planId && byPlanId.get(planId);
      return !!parent && (call.account_id == null || call.account_id === (parent.account_id ?? pass?.account_id))
        && (call.practice_session_id == null || call.practice_session_id === (pass?.id ?? parent.practice_session_id));
    }
    if (pass) return matchesPracticeLink(call, pass, linkedCalls);
    return matchesRecord(call) && sessionDate(call.made_at) === date;
  });
  return { plans, reviews, dailyReview, calls, environment };
}

export function buildScopedReviewQueue(trades: readonly (TradeRecord & ScopeLinked)[], accounts: readonly TradingAccount[],
  scope: ResolvedAgentAccountScope, includeReplay: boolean) {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const items = selectReviewQueue(filterAgentTrades(trades, accounts, scope), { includeReplay: true }).map((trade: TradeRecord & ScopeLinked) => ({
    id: trade.id, account_id: trade.account_id, symbol: trade.symbol, direction: trade.direction, status: trade.status,
    entry_time: trade.entry_time, exit_time: trade.exit_time, review_status: trade.review_status, playbook_id: trade.playbook_id,
    flagged: trade.flagged, is_sample: trade.is_sample,
    workspace: trade.account_id == null ? null : accountEnvironment(byId.get(trade.account_id)),
    practice_session_id: scope.practiceSession?.id ?? trade.practice_session_id ?? null,
  }));
  return { items, count: items.length, include_replay: includeReplay, scope: scope.applied };
}
