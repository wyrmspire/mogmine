// Server only. Never import from a "use client" file.
// RM-C4: canonical session read model ("ask MogMine about Tuesday"). Pure `buildAgentSessionModel` computes the
// session snapshot from repository records without duplicating `buildSessionSummary` (RM-C2) or trade derivation.
import type { TradingAccount } from "../accounts.ts";
import { isReplayAccount, pnlCents } from "../accounts.ts";
import type { DiscretionCall } from "../calls.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { DailyReview } from "../daily-review.ts";
import { coveringDailyReview } from "../day-review-screen.ts";
import type { ArchiveStatus } from "../market-data/archive.ts";
import { readArchiveStatus } from "../market-data/archive.ts";
import type { MoodRecord } from "../mood.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import type { PlanningSession } from "../plans.ts";
import { PLAYBOOK_SEEDS, playbookName } from "../playbooks.ts";
import type { Playbook } from "../playbooks.ts";
import type { Prefs } from "../prefs-sanitize.ts";
import { resolveRSize, resultR, riskCents, riskR } from "../r-size.ts";
import type { RSizeSource } from "../r-size.ts";
import { isReplayTrade } from "../selectors.ts";
import { sessionDate } from "../session.ts";
import { buildSessionSummary } from "../session-summary.ts";
import type { SessionSummary } from "../session-summary.ts";
import { deriveTrade, fromLegacy } from "../trade-document.ts";
import type { DerivedFact, EventBasis, StructuralError, TradeOutcome } from "../trade-document.ts";
import { holdSeconds, isOpen, processRead } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { agentError, agentFail, agentOk, isSessionDate, statusFor } from "./http.ts";
import type { AgentResponse, RateLimiter } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";
import { UNTRUSTED_TEXT_FIELDS, withUntrustedTextMeta } from "./untrusted-text.ts";

export interface AgentSessionInput {
  date?: string | null;
  accountId?: string | null;
  accounts: readonly TradingAccount[];
  trades: readonly TradeRecord[];
  plans: readonly PlanningSession[];
  dailyReviews: readonly DailyReview[];
  moods: readonly MoodRecord[];
  calls: readonly DiscretionCall[];
  playbooks?: readonly Playbook[];
  prefs?: Partial<Pick<Prefs, "riskBudgetUsd">> | null;
  archiveStatus?: ArchiveStatus | null;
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

function collectUntrustedPaths(input: {
  account: TradingAccount | null;
  plans: readonly PlanningSession[];
  trades: readonly TradeRecord[];
  moods: readonly MoodRecord[];
  calls: readonly DiscretionCall[];
  dailyReview: DailyReview | null;
}): string[] {
  const paths: string[] = [];
  if (input.account) {
    for (const field of UNTRUSTED_TEXT_FIELDS.accounts) {
      if (hasField(input.account, field)) paths.push(`account.${field}`);
    }
  }
  for (const field of UNTRUSTED_TEXT_FIELDS.plans) {
    if (input.plans.some((plan) => hasField(plan, field))) paths.push(`plans[].${field}`);
  }
  for (const field of UNTRUSTED_TEXT_FIELDS.trades) {
    if (input.trades.some((trade) => hasField(trade, field))) paths.push(`trades[].${field}`);
  }
  if (input.moods.some((mood) => hasField(mood, "evidence"))) {
    paths.push("moods[].evidence");
  }
  for (const field of ["reasons", "note", "prompt_question", ...UNTRUSTED_TEXT_FIELDS.calls]) {
    const path = `calls[].${field}`;
    if (!paths.includes(path) && input.calls.some((call) => hasField(call, field))) paths.push(path);
  }
  if (input.dailyReview) {
    for (const field of UNTRUSTED_TEXT_FIELDS.daily_reviews) {
      if (hasField(input.dailyReview, field)) paths.push(`daily_review.${field}`);
    }
  }
  return paths;
}

function resolveRequestedDate(rawDate: string | null | undefined, nowMs: number): { ok: true; date: string } | { ok: false; message: string } {
  if (rawDate === undefined || rawDate === null) return { ok: true, date: sessionDate(nowMs) };
  if (typeof rawDate !== "string") return { ok: false, message: "date must be a real date as YYYY-MM-DD, such as 2026-11-24." };
  const trimmed = rawDate.trim();
  if (!isSessionDate(trimmed)) {
    return { ok: false, message: "date must be a real date as YYYY-MM-DD, such as 2026-11-24." };
  }
  return { ok: true, date: trimmed };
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

/** Pure canonical session read model over repository inputs. Delegates summary math to `buildSessionSummary`. */
export function buildAgentSessionModel(input: AgentSessionInput): AgentSessionResult {
  const nowMs = input.nowMs ?? Date.now();
  const dateCheck = resolveRequestedDate(input.date, nowMs);
  if (!dateCheck.ok) {
    return { ok: false, status: 400, error: { code: "invalid", message: dateCheck.message } };
  }
  const sessionDateStr = dateCheck.date;
  const accountId = typeof input.accountId === "string" && input.accountId.trim() !== "" ? input.accountId.trim() : null;
  const selectedAccount = accountId ? input.accounts.find((account) => account.id === accountId) ?? null : null;
  const explicitReplayAccount = selectedAccount != null && isReplayAccount(selectedAccount);

  const sessionTradesAll = input.trades.filter((trade) => sessionDate(trade.entry_time) === sessionDateStr);
  const excludedSamples = sessionTradesAll.filter((trade) => trade.is_sample);
  const nonSampleTrades = sessionTradesAll.filter((trade) => !trade.is_sample);
  const scopedNonSample = accountId ? nonSampleTrades.filter((trade) => trade.account_id === accountId) : nonSampleTrades;

  const replayTrades = scopedNonSample.filter((trade) => isReplayTrade(trade, input.accounts));
  const realTrades = scopedNonSample.filter((trade) => !isReplayTrade(trade, input.accounts));
  const includedTrades = (explicitReplayAccount ? scopedNonSample : realTrades)
    .slice()
    .sort((a, b) => Date.parse(a.entry_time) - Date.parse(b.entry_time) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const sessionPlans = input.plans
    .filter((plan) => plan.session_date === sessionDateStr && !plan.archived)
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const dailyReview = coveringDailyReview(input.dailyReviews, sessionDateStr, accountId) ?? null;

  const process = includedTrades.reduce((acc, trade) => {
    const state = processRead(trade);
    if (state == null) return acc;
    return { followed: acc.followed + (state === "clean" ? 1 : 0), total: acc.total + 1 };
  }, { followed: 0, total: 0 });

  const missingArchiveSessions = input.archiveStatus?.available === true
    && typeof input.archiveStatus.missingRecentSessions === "number"
    && Number.isFinite(input.archiveStatus.missingRecentSessions)
    ? Math.max(0, Math.trunc(input.archiveStatus.missingRecentSessions))
    : null;

  const summary = buildSessionSummary({
    sessionDate: sessionDateStr,
    plans: sessionPlans,
    trades: scopedNonSample,
    accounts: input.accounts,
    review: dailyReview,
    process: process.total > 0 ? process : null,
    dataConfidence: {
      unresolvedFillTimes: 0,
      missingArchiveSessions,
      unverifiedFillTimes: null,
    },
  });

  const includedTradeIds = new Set(includedTrades.map((trade) => trade.id));
  const sessionPlanIds = new Set(sessionPlans.map((plan) => plan.id));
  const plansById = new Map(input.plans.map((plan) => [plan.id, plan] as const));

  const moods = input.moods
    .filter((mood) => includedTradeIds.has(mood.trade_id))
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const calls = input.calls
    .filter((call) => {
      if (call.trade_id != null) return includedTradeIds.has(call.trade_id);
      if (call.plan_session_id != null) {
        if (sessionPlanIds.has(call.plan_session_id)) return true;
        if (plansById.has(call.plan_session_id)) return false;
      }
      return sessionDate(call.made_at) === sessionDateStr;
    })
    .slice()
    .sort((a, b) => Date.parse(a.made_at) - Date.parse(b.made_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const playbooks = input.playbooks && input.playbooks.length > 0 ? input.playbooks : PLAYBOOK_SEEDS;
  const derivedTrades = includedTrades.map((trade) =>
    withUntrustedTextMeta("trades", {
      ...trade,
      derived: buildTradeDerived(trade, input.accounts, input.prefs, playbooks),
    }) as SessionTradeOut,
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
      plans: sessionPlans.map((plan) => withUntrustedTextMeta("plans", plan)) as AgentSessionPayload["plans"],
      trades: derivedTrades,
      replay_count: replayTrades.length,
      moods,
      calls: calls.map((call) => withUntrustedTextMeta("calls", call)) as AgentSessionPayload["calls"],
      daily_review: dailyReview ? (withUntrustedTextMeta("daily_reviews", dailyReview) as AgentSessionPayload["daily_review"]) : null,
      data_quality: {
        needs_attention: summary.dataConfidence.needsAttention,
        unverified: summary.dataConfidence.unverified,
        missing_archive_sessions: missingArchiveSessions,
        unresolved_fill_times: summary.dataConfidence.unresolvedFillTimes,
        unverified_fill_times: null,
        archive_status: input.archiveStatus ?? null,
        trades_missing_initial_stop: includedTrades.filter((trade) => trade.initial_stop_price == null).length,
        unreviewed_trades: includedTrades.filter((trade) => trade.review_status !== "reviewed").length,
        excluded_sample_count: excludedSamples.length,
        excluded_replay_count: explicitReplayAccount ? 0 : replayTrades.length,
      },
      _untrusted_user_text_fields: collectUntrustedPaths({
        account: selectedAccount,
        plans: sessionPlans,
        trades: includedTrades,
        moods,
        calls,
        dailyReview,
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

    const commands = options.commands ?? createJournalCommands(
      createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() }).repositories,
      auth.ctx.userId,
    );

    const [accountsRes, tradesRes, plansRes, dailyReviewsRes, moodsRes, callsRes, playbooksRes, prefsRes, archiveStatus] = await Promise.all([
      commands.list("accounts", { includeArchived: true, includeSamples: false }),
      commands.list("trades", { includeArchived: false, includeSamples: true }),
      commands.list("plans", { includeArchived: true, includeSamples: false }),
      commands.list("daily_reviews", { includeArchived: false, includeSamples: false }),
      commands.list("mood_records", { includeArchived: false, includeSamples: false }),
      commands.list("calls", { includeArchived: false, includeSamples: false }),
      commands.list("playbooks", { includeArchived: true, includeSamples: false }),
      commands.readSingleton("prefs"),
      options.archiveStatus !== undefined ? Promise.resolve(options.archiveStatus) : readArchiveStatus("MES=F", nowMs),
    ]);

    const failed = [accountsRes, tradesRes, plansRes, dailyReviewsRes, moodsRes, callsRes, playbooksRes, prefsRes].find((res) => !res.ok);
    if (failed && !failed.ok) {
      await audit(statusFor(failed.error.code), failed.error.code);
      return respond(agentError(failed.error.code, failed.error.message));
    }
    if (!accountsRes.ok || !tradesRes.ok || !plansRes.ok || !dailyReviewsRes.ok || !moodsRes.ok || !callsRes.ok || !playbooksRes.ok || !prefsRes.ok) {
      await audit(500, "unknown");
      return respond(agentError("unknown", "Something went wrong. Try again."));
    }

    const result = buildAgentSessionModel({
      date: url.searchParams.get("date"),
      accountId: url.searchParams.get("account_id"),
      accounts: accountsRes.value,
      trades: tradesRes.value,
      plans: plansRes.value,
      dailyReviews: dailyReviewsRes.value,
      moods: moodsRes.value,
      calls: callsRes.value,
      playbooks: playbooksRes.value,
      prefs: prefsRes.value?.record ?? null,
      archiveStatus,
      nowMs,
    });

    if (!result.ok) {
      await audit(result.status, result.error.code);
      return respond(agentFail(result.status, result.error.code, result.error.message));
    }

    await audit(200, "ok");
    return respond(agentOk(result.value));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
