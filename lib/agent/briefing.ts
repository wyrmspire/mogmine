// W12 lane M / W13 P1-5, P1-6: the agent briefing. A small, owner-scoped JSON an agent reads at the start of a conversation:
// house rules version, owner defaults, this month's and week's goals with computed progress (owner calendar, America/Chicago,
// the same helpers as Development), the confirmed memories most relevant to the work at hand (with basis and evidence refs),
// candidates waiting for the trader, open review work, recent journal titles and memories needing a re-check.
// Each section says `status`: "ok", "empty" (read fine, nothing there) or "unavailable" (the read failed).
// `buildBriefing` is pure; `readBriefing` reads through the owner-bound command layer only (#185a).
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { Goal } from "../goals.ts";
import type { JournalEntry } from "../journal-entries.ts";
import { effectiveStatus, type MemoryEntry, type MemoryScope } from "../memory.ts";
import { isSwipePlan } from "../swipe/lab-tags.ts";
import { accountEnvironment, type TradingAccount } from "../accounts.ts";
import type { DailyReview } from "../daily-review.ts";
import { currentMonthId, currentWeekId, goalProgress } from "../development-progress.ts";
import type { DrillRecord } from "../drills.ts";
import type { PracticeSession } from "../practice-sessions.ts";
import { selectReviewQueue } from "../review-queue.ts";
import type { TradeRecord } from "../trades.ts";
import { AGENT_API_VERSION } from "./openapi.ts";
import { HOUSE_RULES_VERSION } from "./house-rules.ts";
import { UNTRUSTED_TEXT_RULE } from "./untrusted-text.ts";

export const BRIEFING_CAPS = { confirmed: 30, candidates: 5, openWork: 10, journal: 5, stale: 10, body: 500, title: 160, evidence: 5, bytes: 20_000 } as const;

export interface BriefingFilters { workspace?: string; account_id?: string; playbook_id?: string; practice_session_id?: string }
export type SectionStatus = "ok" | "empty" | "unavailable";
export const BRIEFING_SOURCES = ["memories", "goals", "journal_entries", "trades", "accounts", "daily_reviews", "drills", "practice_sessions"] as const;
export type BriefingSource = (typeof BRIEFING_SOURCES)[number];

export interface BriefingInput {
  nowMs: number;
  filters?: BriefingFilters;
  memories: readonly MemoryEntry[];
  goals: readonly Goal[];
  journal: readonly JournalEntry[];
  trades: readonly TradeRecord[];
  accounts: readonly TradingAccount[];
  reviews?: readonly DailyReview[];
  drills?: readonly DrillRecord[];
  passes?: readonly PracticeSession[];
  /** Sources whose read failed; their sections report `unavailable` instead of looking empty. */
  unavailable?: readonly BriefingSource[];
  timeZone?: string | null;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** Month `YYYY-MM` and ISO week `YYYY-Www` in the owner's calendar (America/Chicago), the same helpers Development uses. */
export function currentPeriods(nowMs: number): { month: string; week: string } {
  return { month: currentMonthId(nowMs), week: currentWeekId(nowMs) };
}

/**
 * -1 = the entry is scoped to something else. Otherwise higher = closer: an exact account/playbook match outranks a workspace
 * match, which outranks a global entry (0).
 */
export function scopeRelevance(scope: MemoryScope, filters: BriefingFilters): number {
  let score = 0;
  for (const [field, wanted, weight] of [["workspace", filters.workspace, 2], ["account_id", filters.account_id, 4], ["playbook_id", filters.playbook_id, 4]] as const) {
    const have = scope[field];
    if (have == null || wanted == null) continue;
    if (have !== wanted) return -1;
    score += weight;
  }
  return score;
}

const toMs = (value: string): number => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T23:59:59.999Z`) : Date.parse(value));
export const isStale = (entry: MemoryEntry, nowMs: number): boolean =>
  entry.status === "confirmed" && !!entry.review_after && toMs(entry.review_after) < nowMs;

const versionParts = (version: string): number[] => version.split(/[^0-9]+/).filter(Boolean).map(Number);
function olderThan(have: string, current: string): boolean {
  const a = versionParts(have);
  const b = versionParts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}

/** A procedure written against an older API or house-rules version may no longer work. Unparseable versions count as stale. */
export function isStaleProcedure(entry: Pick<MemoryEntry, "kind" | "scope">): boolean {
  const version = entry.scope.api_version;
  if (entry.kind !== "procedure" || !version) return false;
  if (versionParts(version).length === 0) return true;
  const current = /^\d{4}-\d{2}-\d{2}/.test(version) ? HOUSE_RULES_VERSION : AGENT_API_VERSION;
  return olderThan(version, current);
}

const byRecent = (a: MemoryEntry, b: MemoryEntry) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0);

function memoryItem(entry: MemoryEntry) {
  return {
    id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title), body: clip(entry.body, BRIEFING_CAPS.body),
    body_truncated: entry.body.length > BRIEFING_CAPS.body || undefined, scope: entry.scope, version: entry.version,
    confirmed_by: entry.confirmed_by ?? "trader", confirmation_basis: entry.confirmation_basis ?? (entry.confirmed_by === "agent" ? null : "trader"),
    review_after: entry.review_after ?? null, evidence: entry.evidence.slice(0, BRIEFING_CAPS.evidence), evidence_count: entry.evidence.length,
    ...(isStaleProcedure(entry) ? { stale_procedure: true, stale_reason: `Written for API version ${entry.scope.api_version}; current is ${AGENT_API_VERSION} (house rules ${HOUSE_RULES_VERSION}). Re-verify before relying on it.` } : {}),
  };
}

function candidateItem(entry: MemoryEntry) {
  return {
    id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title), evidence_count: entry.evidence.length,
    ...(entry.status === "confirmed" ? { note: "Confirmed by an agent outside its authority; treated as a candidate until the trader confirms." } : {}),
  };
}

const status = (unavailable: boolean, count: number): SectionStatus => (unavailable ? "unavailable" : count === 0 ? "empty" : "ok");

const workspaceOfAccount = (account: TradingAccount | undefined) => (account && accountEnvironment(account) === "practice" ? "practice" : "trading");

export function buildBriefing(input: BriefingInput) {
  const { nowMs } = input;
  const filters = input.filters ?? {};
  const down = new Set<BriefingSource>(input.unavailable ?? []);
  const periods = currentPeriods(nowMs);
  const accountById = new Map(input.accounts.map((account) => [account.id, account]));
  const live = input.memories.filter((entry) => !entry.archived && !isSwipePlan(entry));
  const scored = live.map((entry) => ({ entry, score: scopeRelevance(entry.scope, filters) })).filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score || byRecent(a.entry, b.entry));
  const ranked = scored.filter((item) => effectiveStatus(item.entry) === "confirmed");
  const candidates = scored.filter((item) => effectiveStatus(item.entry) === "candidate").map((item) => item.entry);

  const progressData = { trades: input.trades, accounts: input.accounts, reviews: input.reviews ?? [], drills: input.drills ?? [], passes: input.passes ?? [] };
  const progressDown = ["trades", "accounts", "daily_reviews", "drills", "practice_sessions"].some((source) => down.has(source as BriefingSource));
  const activeGoal = (horizon: "month" | "week", period: string) => {
    const goal = input.goals.find((item) => !item.archived && item.status === "active" && item.horizon === horizon && item.period === period);
    if (!goal) return null;
    return {
      id: goal.id, period: goal.period, title: clip(goal.title, BRIEFING_CAPS.title), status: goal.status,
      targets: progressDown ? goal.targets.map((t) => ({ kind: t.kind, target: t.target, ...(t.label ? { label: t.label } : {}) }))
        : goalProgress(goal, progressData).map((p) => ({ kind: p.kind, label: p.label, target: p.goal, count: p.count, met: p.met, manual: p.manual })),
      progress_status: progressDown ? ("unavailable" as const) : ("ok" as const),
    };
  };
  const month = activeGoal("month", periods.month);
  const week = activeGoal("week", periods.week);

  const queue = selectReviewQueue(input.trades, { accounts: input.accounts, includeReplay: filters.workspace === "practice" })
    .filter((trade) => (!filters.account_id || trade.account_id === filters.account_id)
      && (!filters.playbook_id || trade.playbook_id === filters.playbook_id)
      && (!filters.workspace || workspaceOfAccount(trade.account_id ? accountById.get(trade.account_id) : undefined) === filters.workspace));
  const journal = input.journal.filter((entry) => !entry.archived
    && (!filters.workspace || entry.workspace === filters.workspace)
    && (!filters.practice_session_id || entry.practice_session_id === filters.practice_session_id)
    && (filters.practice_session_id
      ? (!filters.account_id || entry.account_id === filters.account_id)
      : (!filters.account_id || !entry.account_id || entry.account_id === filters.account_id)))
    .sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : a.id < b.id ? -1 : 1))
    .slice(0, filters.practice_session_id ? BRIEFING_CAPS.openWork : BRIEFING_CAPS.journal);
  const stale = scored.map((item) => item.entry).filter((entry) => entry.status === "confirmed" && (isStale(entry, nowMs) || isStaleProcedure(entry))).slice(0, BRIEFING_CAPS.stale);
  const memoriesDown = down.has("memories");
  const queueDown = down.has("trades") || down.has("accounts");

  const body = {
    generated_at: new Date(nowMs).toISOString(),
    house_rules_version: HOUSE_RULES_VERSION,
    untrusted_text_rule: UNTRUSTED_TEXT_RULE,
    filters,
    owner: { time_zone: input.timeZone ?? null, calendar_zone: "America/Chicago" },
    goals: {
      status: status(down.has("goals"), (month ? 1 : 0) + (week ? 1 : 0)),
      week_id: periods.week, month_id: periods.month, month, week,
    },
    memories: {
      status: status(memoriesDown, ranked.length + candidates.length),
      confirmed: ranked.slice(0, BRIEFING_CAPS.confirmed).map((item) => memoryItem(item.entry)),
      confirmed_total: ranked.length,
      candidates_to_review: { count: candidates.length, top: candidates.slice(0, BRIEFING_CAPS.candidates).map(candidateItem) },
    },
    open_work: {
      status: status(queueDown, queue.length), review_queue_count: queue.length,
      items: queue.slice(0, BRIEFING_CAPS.openWork).map((t) => ({ id: t.id, account_id: t.account_id ?? null, symbol: t.symbol, entry_time: t.entry_time })),
    },
    recent_journal: {
      status: status(down.has("journal_entries"), journal.length),
      // Pass-scoped: carry the words, picture status and links, so a fresh reviewer can recover an
      // unfinished decision (including a deliberate wait) from the pass alone, without its id.
      items: journal.map((entry) => filters.practice_session_id
        ? {
          id: entry.id, kind: entry.kind, title: clip(entry.title ?? "", BRIEFING_CAPS.title), recorded_at: entry.recorded_at,
          body: clip(entry.body, BRIEFING_CAPS.body), body_truncated: entry.body.length > BRIEFING_CAPS.body || undefined,
          workspace: entry.workspace, account_id: entry.account_id ?? null, practice_session_id: entry.practice_session_id ?? null,
          attachment_ids: entry.attachment_ids, refs: entry.refs,
        }
        : { id: entry.id, kind: entry.kind, title: clip(entry.title ?? "", BRIEFING_CAPS.title), recorded_at: entry.recorded_at }),
    },
    stale_memories: {
      status: status(memoriesDown, stale.length),
      items: stale.map((entry) => ({ id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title), review_after: entry.review_after ?? null, ...(isStaleProcedure(entry) ? { stale_procedure: true } : {}) })),
    },
  };
  // Keep the briefing small: drop the least relevant confirmed memories until it fits.
  while (body.memories.confirmed.length > 1 && JSON.stringify(body).length > BRIEFING_CAPS.bytes) body.memories.confirmed.pop();
  return body;
}

export type Briefing = ReturnType<typeof buildBriefing>;

/** Reads one owner's records through the bound commands and builds the briefing. A failed read marks its sections unavailable. */
export async function readBriefing(commands: JournalCommands, nowMs: number, filters: BriefingFilters = {}): Promise<Briefing> {
  const query = { includeArchived: false, includeSamples: false } as const;
  const sources = await Promise.all(BRIEFING_SOURCES.map(async (key) => [key, key === "journal_entries" && filters.practice_session_id
    ? await commands.listFiltered(key, { ...query, limit: 500 }, {
      practice_session_id: filters.practice_session_id,
      ...(filters.workspace ? { workspace: filters.workspace } : {}),
      ...(filters.account_id ? { account_id: filters.account_id } : {}),
    })
    : await commands.list(key, key === "accounts" ? { includeArchived: true, includeSamples: false } : query)] as const));
  const prefs = await commands.readSingleton("prefs");
  const unavailable = sources.filter(([, result]) => !result.ok).map(([key]) => key);
  const rows = <K extends BriefingSource>(key: K) => {
    const result = sources.find(([name]) => name === key)?.[1];
    return (result?.ok ? result.value : []) as never[];
  };
  return buildBriefing({
    nowMs, filters, unavailable, memories: rows("memories"), goals: rows("goals"), journal: rows("journal_entries"), trades: rows("trades"),
    accounts: rows("accounts"), reviews: rows("daily_reviews"), drills: rows("drills"), passes: rows("practice_sessions"),
    timeZone: prefs.ok ? prefs.value?.record.timeZone ?? null : null,
  });
}
