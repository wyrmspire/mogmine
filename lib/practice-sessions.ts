// AS-5. Each pass has its own identity and two independent clocks.
import { isPracticeAccount, type TradingAccount } from "./accounts.ts";
import { dayStats } from "./selectors.ts";
import { sessionDate } from "./session.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";
import { resolveActiveWriteAccount, type WorkspaceId, type WorkspaceResumeState, type WorkspaceWriteTargets } from "./workspace-state.ts";

const statuses = ["active", "paused", "completed", "archived"] as const;

export interface PracticeSession {
  id: string;
  user_id: string;
  account_id: string;
  title: string;
  market_date: string;
  cursor_time: string;
  playbook_id: string | null;
  playbook_version: number | null;
  plan_id: string | null;
  trade_ids: readonly string[];
  call_ids: readonly string[];
  review_id: string | null;
  lesson: string;
  status: (typeof statuses)[number];
  started_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface PracticeSessionScope {
  workspace: WorkspaceId;
  writeTargets: WorkspaceWriteTargets | null | undefined;
  accounts: readonly TradingAccount[];
}

export function resolvePracticeAccount(scope: PracticeSessionScope): TradingAccount | null {
  if (scope.workspace !== "practice") return null;
  const account = resolveActiveWriteAccount("practice", scope.writeTargets, scope.accounts);
  return account && validId(account.user_id) && isPracticeCampaign(account) ? account : null;
}

function isPracticeCampaign(account: TradingAccount) {
  // B1 supports legacy replay accounts. Reject contradictory or unknown classifications.
  return isPracticeAccount(account) && (account.environment === undefined || account.environment === "practice")
    && (account.mode === undefined || account.mode === "replay");
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && value.trim() === value;
}

function instant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || !validDate(match[1])) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const ids = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter(validId))] : [];
const optionalId = (value: unknown) => validId(value) ? value : null;

export function sanitizePracticeSession(raw: unknown): PracticeSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const { id, user_id, account_id, market_date, title } = row;
  const status = statuses.find((value) => value === row.status);
  const started_at = instant(row.started_at);
  const updated_at = instant(row.updated_at);
  const completed_at = instant(row.completed_at);
  const cursor_time = instant(row.cursor_time);
  if (!validId(id) || !validId(user_id) || !validId(account_id) || !validDate(market_date)
    || typeof title !== "string" || !title.trim() || !status || !cursor_time || sessionDate(cursor_time) !== market_date
    || !started_at || !updated_at || updated_at < started_at
    || (row.completed_at != null && !completed_at)
    || (status === "completed" && !completed_at)
    || (completed_at && (status === "active" || status === "paused" || completed_at < started_at || completed_at > updated_at))) return null;

  const playbook_id = optionalId(row.playbook_id);
  const version = row.playbook_version;
  return {
    id, user_id, account_id, market_date, title: title.trim().slice(0, 200), status,
    cursor_time, started_at, updated_at, completed_at, playbook_id,
    playbook_version: playbook_id && typeof version === "number" && Number.isSafeInteger(version) && version >= 1 ? version : null,
    plan_id: optionalId(row.plan_id), trade_ids: ids(row.trade_ids), call_ids: ids(row.call_ids),
    review_id: optionalId(row.review_id), lesson: typeof row.lesson === "string" ? row.lesson.trim() : "",
  };
}

/** Valid sessions from a stored list; bad or duplicate rows are dropped (the backup sanitizer stays all-or-nothing). */
export function sanitizePracticeSessions(raw: unknown): PracticeSession[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, PracticeSession>();
  for (const value of raw) {
    const session = sanitizePracticeSession(value);
    if (session && !byId.has(session.id)) byId.set(session.id, session);
  }
  return [...byId.values()];
}

export function practiceSessionMatchesAccount(session: PracticeSession, account: TradingAccount): boolean {
  return isPracticeCampaign(account) && session.account_id === account.id && session.user_id === account.user_id;
}

export function canResumePracticeSession(session: PracticeSession): boolean {
  return session.status === "active" || session.status === "paused";
}

export function practiceSessionResume(session: PracticeSession): WorkspaceResumeState["practice"] {
  return { accountId: session.account_id, sessionId: session.id, marketDate: session.market_date, cursorTime: session.cursor_time };
}

export interface CampaignSummary {
  reps: number;
  targetReps: number | null;
  resultR: number | null;
  resultCount: number;
  processFollowed: number;
  processTotal: number;
}

type CampaignTrade = TradeRecord & { practice_session_id?: string | null };

export function computeCampaignSummary(
  account: TradingAccount, sessions: readonly PracticeSession[], trades: readonly CampaignTrade[], rOpts?: RSizeOptions,
): CampaignSummary {
  const scopedSessions = sessions.filter((session) => session.status !== "archived" && practiceSessionMatchesAccount(session, account));
  const sessionIds = new Set(scopedSessions.map((session) => session.id));
  const tradeIds = new Set(scopedSessions.flatMap((session) => session.trade_ids));
  const reps = new Map<string, CampaignTrade>();
  for (const trade of trades) {
    if (trade.is_sample || trade.account_id !== account.id || trade.user_id !== account.user_id || reps.has(trade.id)) continue;
    const linked = trade.practice_session_id == null ? tradeIds.has(trade.id) : sessionIds.has(trade.practice_session_id);
    if (linked) reps.set(trade.id, trade);
  }
  const stats = dayStats([...reps.values()], {
    accounts: [rOpts?.accounts?.find((item) => item.id === account.id) ?? account],
    prefs: rOpts?.prefs,
  });
  const target = account.target_reps;
  return {
    reps: stats.count, targetReps: isPracticeCampaign(account) && target && Number.isSafeInteger(target) && target > 0 ? target : null,
    resultR: stats.netR, resultCount: stats.withR, processFollowed: stats.processFollowed, processTotal: stats.processGraded,
  };
}

export interface PassSummary {
  reps: number;
  resultR: number | null;
}

/** One pass's own reps and result, with the campaign's linking rule: a trade belongs by its practice_session_id, or by the pass's trade_ids when it carries none. */
export function computePassSummary(
  session: PracticeSession, account: TradingAccount, trades: readonly CampaignTrade[], rOpts?: RSizeOptions,
): PassSummary {
  const linkedIds = new Set(session.trade_ids);
  const reps = trades.filter((trade) => !trade.is_sample && trade.account_id === account.id && trade.user_id === account.user_id
    && (trade.practice_session_id == null ? linkedIds.has(trade.id) : trade.practice_session_id === session.id));
  const stats = dayStats(reps, {
    accounts: [rOpts?.accounts?.find((item) => item.id === account.id) ?? account],
    prefs: rOpts?.prefs,
  });
  return { reps: stats.count, resultR: stats.netR };
}

/** The account's practice trades no pass claims: no practice_session_id and in no session's trade_ids, oldest first. */
export function unlinkedPracticeTrades(
  account: TradingAccount, sessions: readonly PracticeSession[], trades: readonly CampaignTrade[],
): CampaignTrade[] {
  const claimed = new Set(sessions.filter((session) => session.account_id === account.id).flatMap((session) => session.trade_ids));
  return trades.filter((trade) => !trade.is_sample && trade.account_id === account.id && trade.user_id === account.user_id
    && trade.practice_session_id == null && !claimed.has(trade.id))
    .sort((a, b) => Date.parse(a.entry_time) - Date.parse(b.entry_time) || a.id.localeCompare(b.id));
}

/** Pure backlink recovery helper: reconcile session trade_ids and review_id from authoritative child records. */
export function recoverPracticeSessionBacklinks(
  session: PracticeSession,
  trades: readonly (TradeRecord & { practice_session_id?: string | null })[],
  reviews?: readonly { id: string; practice_session_id?: string | null }[],
): { trade_ids: string[]; review_id: string | null } {
  const tradeIds = [...new Set(
    trades.filter((trade) => !trade.is_sample && trade.account_id === session.account_id && trade.user_id === session.user_id && trade.practice_session_id === session.id)
      .map((trade) => trade.id)
  )];
  let reviewId: string | null = session.review_id;
  if (reviews) {
    const matching = reviews.find((r) => r.practice_session_id === session.id);
    if (matching) reviewId = matching.id;
  }
  return { trade_ids: tradeIds, review_id: reviewId };
}
