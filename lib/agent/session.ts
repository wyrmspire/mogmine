// Server only. Never import from a "use client" file.
// RM-C4: canonical session read model ("ask MogMine about Tuesday"). Pure `buildAgentSessionModel` computes the
// session snapshot from repository records without duplicating `buildSessionSummary` (RM-C2) or trade derivation.
import { pnlCents, type TradingAccount } from "../accounts.ts";
import { filterToAccountView, splitTradesByEnvironment } from "../account-view.ts";
import type { DiscretionCall } from "../calls.ts";
import { createJournalCommands, type AgentListFilters, type JournalCommands } from "../commands/journal-commands.ts";
import type { DailyReview } from "../daily-review.ts";
import { readArchiveStatus, type ArchiveStatus } from "../market-data/archive.ts";
import type { MoodRecord } from "../mood.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import type { PlanningSession } from "../plans.ts";
import { PLAYBOOK_SEEDS, playbookName, type Playbook } from "../playbooks.ts";
import type { Prefs } from "../prefs-sanitize.ts";
import { resolveRSize, resultR, riskCents, riskR, type RSizeSource } from "../r-size.ts";
import { previousRegularSessionDate, sessionDate } from "../session.ts";
import { buildSessionSummary, type SessionSummary } from "../session-summary.ts";
import { deriveTrade, fromLegacy, type DerivedFact, type EventBasis, type StructuralError, type TradeOutcome } from "../trade-document.ts";
import { holdSeconds, isOpen, processRead, type TradeRecord } from "../trades.ts";
import { agentError, agentOk, statusFor, type AgentErrorCode, type AgentResponse, type RateLimiter } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter, type AgentServerDeps } from "./server-auth.ts";
import { UNTRUSTED_TEXT_FIELDS, withUntrustedTextMeta } from "./untrusted-text.ts";
import { filterAgentSessionRecords, filterAgentTrades, parseAccountScopeParams, readAgentPracticeSession, rejectAgentScope, resolveAgentAccountScope, resolveAgentSessionDate,
  type AppliedAccountScope, type ResolvedAgentAccountScope } from "./account-scope-params.ts";

export interface SessionArchiveCoverage {
  session_date: string;
  status: "complete" | "partial" | "missing" | "closed";
}

export interface AgentSessionInput {
  date?: string | null;
  accountId?: string | null;
  scope?: ResolvedAgentAccountScope;
  accounts: readonly TradingAccount[];
  trades: readonly TradeRecord[];
  plans: readonly PlanningSession[];
  dailyReviews: readonly DailyReview[];
  moods: readonly MoodRecord[];
  calls: readonly DiscretionCall[];
  playbooks?: readonly Playbook[];
  prefs?: Partial<Pick<Prefs, "riskBudgetUsd">> | null;
  archiveStatus?: ArchiveStatus | null;
  sessionCoverage?: SessionArchiveCoverage | null;
  nowMs?: number;
}

export interface SessionTradeDerived {
  pnl_cents: number | null;
  pnl_usd: number | null;
  ticks: number | null;
  contract_ticks: number | null;
  points: number | null;
  outcome: TradeOutcome | null;
  outcome_basis: EventBasis | null;
  is_scratch: boolean;
  result_r: number | null;
  risk_cents: number | null;
  risk_r: number | null;
  r_size_cents: number;
  r_size_source: RSizeSource;
  stated_risk_r: number | null;
  stop_r_multiple: number | null;
  initial_risk_cents: number | null;
  planned_r: number | null;
  stop_move_count: number;
  stop_widened: boolean;
  facts: DerivedFact[];
  errors: StructuralError[];
  hold_seconds: number | null;
  session_date: string;
  playbook_name: string | null;
}

export type SessionTradeOut = TradeRecord & {
  derived: SessionTradeDerived;
  _untrusted_user_text_fields?: readonly string[];
};

export interface SessionDataQuality {
  needs_attention: boolean;
  unverified: boolean;
  missing_archive_sessions: number | null;
  unresolved_fill_times: number;
  unverified_fill_times: number | null;
  archive_status: ArchiveStatus | null;
  trades_missing_initial_stop: number;
  unreviewed_trades: number;
  excluded_sample_count: number;
  excluded_replay_count: number;
}

export interface AgentSessionPayload {
  session_date: string;
  account_id: string | null;
  account: (TradingAccount & { _untrusted_user_text_fields?: readonly string[] }) | null;
  summary: SessionSummary;
  scope: AppliedAccountScope;
  summaries: { trading: SessionSummary; practice: SessionSummary } | null;
  plans: Array<PlanningSession & { _untrusted_user_text_fields?: readonly string[] }>;
  trades: SessionTradeOut[];
  replay_count: number;
  moods: MoodRecord[];
  calls: Array<DiscretionCall & { _untrusted_user_text_fields?: readonly string[] }>;
  daily_review: (DailyReview & { _untrusted_user_text_fields?: readonly string[] }) | null;
  data_quality: SessionDataQuality;
  _untrusted_user_text_fields: string[];
}

export type AgentSessionResult =
  | { ok: true; value: AgentSessionPayload }
  | { ok: false; status: 400; error: { code: "invalid"; message: string } };

const hasField = (obj: unknown, key: string): boolean =>
  !!obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
const byTime = <T extends { id: string }>(timeOf: (item: T) => string) =>
  (a: T, b: T) => Date.parse(timeOf(a)) - Date.parse(timeOf(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function collectUntrustedPaths(input: {
  account: TradingAccount | null;
  plans: readonly PlanningSession[];
  trades: readonly TradeRecord[];
  moods: readonly MoodRecord[];
  calls: readonly DiscretionCall[];
  dailyReview: DailyReview | null;
}): string[] {
  const paths: string[] = [];
  const pushAll = (prefix: string, items: readonly unknown[], fields: readonly string[]) => {
    for (const field of fields) {
      const path = `${prefix}.${field}`;
      if (!paths.includes(path) && items.some((item) => hasField(item, field))) paths.push(path);
    }
  };
  if (input.account) pushAll("account", [input.account], UNTRUSTED_TEXT_FIELDS.accounts);
  pushAll("plans[]", input.plans, UNTRUSTED_TEXT_FIELDS.plans);
  pushAll("trades[]", input.trades, UNTRUSTED_TEXT_FIELDS.trades);
  pushAll("moods[]", input.moods, ["evidence"]);
  pushAll("calls[]", input.calls, ["reasons", "note", "prompt_question", ...UNTRUSTED_TEXT_FIELDS.calls]);
  if (input.dailyReview) pushAll("daily_review", [input.dailyReview], UNTRUSTED_TEXT_FIELDS.daily_reviews);
  return paths;
}

function buildTradeDerived(
  trade: TradeRecord,
  accounts: readonly TradingAccount[],
  prefs: Partial<Pick<Prefs, "riskBudgetUsd">> | null | undefined,
  playbooks: readonly Playbook[],
): SessionTradeDerived {
  const docDerived = deriveTrade(fromLegacy(trade));
  const resolvedR = resolveRSize(trade, accounts, prefs);
  return {
    pnl_cents: docDerived.pnl_cents ?? pnlCents(trade),
    pnl_usd: docDerived.pnl_usd,
    ticks: docDerived.ticks,
    contract_ticks: docDerived.contract_ticks,
    points: docDerived.points,
    outcome: docDerived.outcome,
    outcome_basis: docDerived.outcome_basis,
    is_scratch: docDerived.is_scratch,
    result_r: resultR(trade, resolvedR),
    risk_cents: riskCents(trade),
    risk_r: riskR(trade, resolvedR),
    r_size_cents: resolvedR.cents,
    r_size_source: resolvedR.source,
    stated_risk_r: trade.stated_risk_r ?? null,
    stop_r_multiple: docDerived.r_multiple,
    initial_risk_cents: docDerived.initial_risk_cents,
    planned_r: docDerived.planned_r,
    stop_move_count: docDerived.stop_move_count,
    stop_widened: docDerived.stop_widened,
    facts: docDerived.facts,
    errors: docDerived.errors,
    hold_seconds: isOpen(trade) ? null : holdSeconds(trade),
    session_date: sessionDate(trade.entry_time),
    playbook_name: playbookName(trade.playbook_id, playbooks),
  };
}

function isWithinRecentArchiveWindow(targetDate: string, todayDate: string, count = 5): boolean {
  let cursor = previousRegularSessionDate(todayDate);
  for (let i = 0; i < count; i += 1) {
    if (cursor === targetDate) return true;
    cursor = previousRegularSessionDate(cursor);
  }
  return false;
}

function resolveMissingArchiveSessions(
  sessionDateStr: string,
  todayDate: string,
  archiveStatus: ArchiveStatus | null | undefined,
  sessionCoverage: SessionArchiveCoverage | null | undefined,
): number | null {
  if (sessionCoverage && sessionCoverage.session_date === sessionDateStr) {
    return sessionCoverage.status === "partial" || sessionCoverage.status === "missing" ? 1 : 0;
  }
  if (!archiveStatus?.available) return null;
  const recentMissing = typeof archiveStatus.missingRecentSessions === "number" && Number.isFinite(archiveStatus.missingRecentSessions)
    ? Math.max(0, Math.trunc(archiveStatus.missingRecentSessions))
    : null;
  if (sessionDateStr === todayDate) return recentMissing;
  if (sessionDateStr > todayDate) return null;
  // Historical session: never conflate today's `missingRecentSessions` onto an earlier day.
  if (archiveStatus.state === "empty_archive" && archiveStatus.coveredSessions === 0) return 1;
  if (recentMissing === 0 && isWithinRecentArchiveWindow(sessionDateStr, todayDate)) return 0;
  return null;
}

/** Pure canonical session read model over repository inputs. Delegates summary math to `buildSessionSummary`. */
export function buildAgentSessionModel(input: AgentSessionInput): AgentSessionResult {
  const nowMs = input.nowMs ?? Date.now();
  const invalid = (message: string): AgentSessionResult => ({ ok: false, status: 400, error: { code: "invalid", message } });
  const accountId = input.accountId?.trim() || null;
  const resolved = input.scope ? { ok: true as const, value: input.scope } : resolveAgentAccountScope({
    workspace: null, accountId, accountIds: null, practiceSessionId: null, includeReplay: false,
  }, input.accounts);
  if (!resolved.ok) return invalid(resolved.message);
  const scope = resolved.value;
  const pass = scope.practiceSession;
  const dateCheck = resolveAgentSessionDate(input.date, nowMs, pass?.market_date);
  if (!dateCheck.ok) return invalid(dateCheck.message);
  const sessionDateStr = dateCheck.value;
  const selectedAccount = accountId ? input.accounts.find((account) => account.id === accountId) ?? null : null;
  const onDate = input.trades.filter((trade) => sessionDate(trade.entry_time) === sessionDateStr);
  const scopedTrades = filterAgentTrades(onDate, input.accounts, scope);
  const includedTrades = scopedTrades.filter((trade) => !trade.is_sample).sort(byTime((t) => t.entry_time));
  const { practice: replayTrades } = splitTradesByEnvironment(includedTrades, input.accounts);
  const legacyExcluded = scope.applied.source === "default"
    ? filterToAccountView(onDate, input.accounts, "practice").filter((trade) => !trade.is_sample) : [];
  const { plans, reviews, dailyReview, calls, environment } = filterAgentSessionRecords({
    ...input, scope, date: sessionDateStr, trades: includedTrades,
  });
  const sessionPlans = plans.sort(byTime((plan) => plan.created_at));
  const missingArchiveSessions = resolveMissingArchiveSessions(sessionDateStr, sessionDate(nowMs), input.archiveStatus, input.sessionCoverage);
  const summarize = (trades: readonly TradeRecord[], plans: readonly PlanningSession[], review: DailyReview | null,
    excluded: readonly TradeRecord[] = []) => {
    const process = trades.map(processRead).filter((state) => state != null);
    return buildSessionSummary({ sessionDate: sessionDateStr, plans, trades: [...trades, ...excluded], accounts: input.accounts, review,
      process: { followed: process.filter((state) => state === "clean").length, total: process.length },
      dataConfidence: { missingArchiveSessions, unverifiedFillTimes: trades.length ? null : 0,
        unresolvedFillTimes: trades.filter((trade) => trade.status === "closed" && (!trade.exit_time || !Number.isFinite(Date.parse(trade.exit_time)))).length },
    });
  };
  const summarizeEnvironment = (workspace: "trading" | "practice") => summarize(
    includedTrades.filter((trade) => environment(trade) === workspace),
    sessionPlans.filter((plan) => plan.account_id != null && environment(plan) === workspace),
    reviews.find((review) => review.account_id != null && environment(review) === workspace) ?? null,
  );
  const summaries = scope.applied.workspace === null ? { trading: summarizeEnvironment("trading"), practice: summarizeEnvironment("practice") } : null;
  const summary = summaries?.trading ?? summarize(includedTrades, sessionPlans, dailyReview, legacyExcluded);
  const includedTradeIds = new Set(includedTrades.map((trade) => trade.id));
  const moods = input.moods.filter((mood) => includedTradeIds.has(mood.trade_id)).sort(byTime((m) => m.created_at));
  calls.sort(byTime((call) => call.made_at));
  const playbooks = input.playbooks && input.playbooks.length > 0 ? input.playbooks : PLAYBOOK_SEEDS;
  const derivedTrades = includedTrades.map((trade) =>
    withUntrustedTextMeta("trades", { ...trade, derived: buildTradeDerived(trade, input.accounts, input.prefs, playbooks) }) as SessionTradeOut,
  );

  return {
    ok: true,
    value: {
      session_date: sessionDateStr,
      account_id: accountId,
      account: selectedAccount
        ? (withUntrustedTextMeta("accounts", selectedAccount) as TradingAccount & { _untrusted_user_text_fields?: readonly string[] })
        : null,
      summary,
      scope: scope.applied,
      summaries,
      plans: sessionPlans.map((plan) => withUntrustedTextMeta("plans", plan)) as AgentSessionPayload["plans"],
      trades: derivedTrades,
      replay_count: replayTrades.length + legacyExcluded.length,
      moods,
      calls: calls.map((call) => withUntrustedTextMeta("calls", call)) as AgentSessionPayload["calls"],
      daily_review: dailyReview ? (withUntrustedTextMeta("daily_reviews", dailyReview) as AgentSessionPayload["daily_review"]) : null,
      data_quality: {
        needs_attention: summary.dataConfidence.needsAttention,
        unverified: summary.dataConfidence.unverified,
        missing_archive_sessions: missingArchiveSessions,
        unresolved_fill_times: summary.dataConfidence.unresolvedFillTimes,
        unverified_fill_times: includedTrades.length ? null : 0,
        archive_status: input.archiveStatus ?? null,
        trades_missing_initial_stop: includedTrades.filter((trade) => trade.initial_stop_price == null).length,
        unreviewed_trades: includedTrades.filter((trade) => trade.review_status !== "reviewed").length,
        excluded_sample_count: scopedTrades.length - includedTrades.length,
        excluded_replay_count: legacyExcluded.length,
      },
      _untrusted_user_text_fields: collectUntrustedPaths({
        account: selectedAccount, plans: sessionPlans, trades: includedTrades, moods, calls, dailyReview,
      }),
    },
  };
}

// ---- HTTP handler -------------------------------------------------------------------------------------------------------

export interface AgentSessionRouteOptions {
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
  commands?: JournalCommands;
  archiveStatus?: ArchiveStatus | null;
  sessionCoverage?: SessionArchiveCoverage | null;
  now?: () => number;
}

function respond(response: AgentResponse): Response {
  return Response.json(response.body, {
    status: response.status,
    headers: { ...response.headers, "Cache-Control": "no-store" },
  });
}

/** Authenticates with `read` scope and returns the canonical session read model (`GET /api/v1/session`). */
export async function handleAgentSessionRoute(
  req: Request,
  options: AgentSessionRouteOptions = {},
): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return Response.json(
      { ok: false, error: { code: "invalid", message: "Method not allowed." } },
      { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } },
    );
  }
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) {
    return respond(agentError("unavailable", "The agent API is off on this deployment."));
  }
  const url = new URL(req.url);
  const path = url.pathname.slice(0, 300);
  const nowMs = (options.now ?? deps.now)();

  try {
    const auth = await authenticateAgent(req, deps, options.limiter ?? sharedReadLimiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method: req.method, path, status: auth.status, outcome: auth.code, recordType: "session" });
      return respond(auth);
    }

    const audit = (status: number, outcome: string) =>
      recordAgentUse(deps, auth.ctx, { method: req.method, path, status, outcome, recordType: "session" });

    const scopeError = async (message: string, status?: 400 | 500) => respond(await rejectAgentScope(audit, message, status));
    const parsed = parseAccountScopeParams(url.searchParams);
    if (!parsed.ok) return scopeError(parsed.message);
    const { accountId, practiceSessionId } = parsed.value;
    if (url.searchParams.getAll("date").length > 1) return scopeError("date may only be supplied once.");
    const pass = await readAgentPracticeSession(auth.ctx.db, auth.ctx.userId, practiceSessionId);
    if (!pass.ok) return scopeError(pass.message, pass.status);
    const dateCheck = resolveAgentSessionDate(url.searchParams.get("date"), nowMs, pass.value?.market_date);
    if (!dateCheck.ok) return scopeError(dateCheck.message);
    const requestedDate = dateCheck.value;

    const commands = options.commands ?? createJournalCommands(
      createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() }).repositories,
      auth.ctx.userId,
    );
    const readFailure = async (error: { code: AgentErrorCode; message: string }) => {
      await audit(statusFor(error.code), error.code);
      return respond(agentError(error.code, error.message));
    };
    const accountsRes = await commands.list("accounts", { includeArchived: true, includeSamples: false });
    if (!accountsRes.ok) return readFailure(accountsRes.error);
    const scope = resolveAgentAccountScope(parsed.value, accountsRes.value, pass.value);
    if (!scope.ok) return scopeError(scope.message);
    // JournalCommands applies CME session-date semantics, including the previous evening's Globex trades.
    const tradeAccountId = pass.value?.account_id ?? accountId;
    const tradeFilters: AgentListFilters = { session_date: requestedDate, ...(tradeAccountId ? { account_id: tradeAccountId } : {}) };
    const [tradesRes, plansRes, dailyReviewsRes, callsRes, playbooksRes, prefsRes, archiveStatus] = await Promise.all([
      commands.listFiltered("trades", { includeArchived: false, includeSamples: true }, tradeFilters),
      commands.listFiltered("plans", { includeArchived: true, includeSamples: false }, { session_date: requestedDate }),
      commands.listFiltered("daily_reviews", { includeArchived: false, includeSamples: false }, { session_date: requestedDate }),
      commands.list("calls", { includeArchived: false, includeSamples: false }),
      commands.list("playbooks", { includeArchived: true, includeSamples: false }),
      commands.readSingleton("prefs"),
      options.archiveStatus !== undefined ? Promise.resolve(options.archiveStatus) : readArchiveStatus("MES=F", nowMs),
    ]);

    if (!tradesRes.ok) return readFailure(tradesRes.error);
    if (!plansRes.ok) return readFailure(plansRes.error);
    if (!dailyReviewsRes.ok) return readFailure(dailyReviewsRes.error);
    if (!callsRes.ok) return readFailure(callsRes.error);
    if (!playbooksRes.ok) return readFailure(playbooksRes.error);
    if (!prefsRes.ok) return readFailure(prefsRes.error);
    const sessionTradeIds = new Set(filterAgentTrades(tradesRes.value, accountsRes.value, scope.value)
      .filter((trade) => !trade.is_sample && sessionDate(trade.entry_time) === requestedDate).map((trade) => trade.id));
    const moodResults = await Promise.all([...sessionTradeIds].map((tradeId) =>
      commands.list("mood_records", { includeArchived: false, includeSamples: false, parentId: tradeId })));
    const failedMood = moodResults.find((res) => !res.ok);
    if (failedMood && !failedMood.ok) return readFailure(failedMood.error);
    const moods = Array.from(new Map(
      moodResults.flatMap((res) => (res.ok ? res.value : [])).map((mood) => [mood.id, mood] as const),
    ).values());

    const result = buildAgentSessionModel({
      date: requestedDate,
      accountId,
      scope: scope.value,
      accounts: accountsRes.value,
      trades: tradesRes.value,
      plans: plansRes.value,
      dailyReviews: dailyReviewsRes.value,
      moods,
      calls: callsRes.value,
      playbooks: playbooksRes.value,
      prefs: prefsRes.value?.record ?? null,
      archiveStatus,
      sessionCoverage: options.sessionCoverage,
      nowMs,
    });

    if (!result.ok) return scopeError(result.error.message);

    await audit(200, "ok");
    return respond(agentOk(result.value));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
