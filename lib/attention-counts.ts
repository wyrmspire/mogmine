// Attention counts (Wave 25 Lane E): the numbers behind the app's red nav bubbles.
// Pure: no DOM, no React, no storage. The UI (AppShell / SectionNav via
// components/useAttentionCounts.ts) and the owner State snapshot
// (lib/state-snapshot.ts) both consume this module so the bubbles and the
// /state read can never disagree about what "waiting" means.
//
// The owner's rule (2026-12-05): the number on an area is always the count of
// things WAITING in that area, and a bubble clears by doing the work — never
// by dismissing it. PromptDismissal records (lib/calls.ts) therefore play no
// part here: they snooze per-trade discretionary prompts, and none of these
// counts is a prompt. Dismissing a prompt does not review a trade, file a
// playbook or confirm a memory, so it must not shrink a bubble.
import { effectiveStatus, type MemoryEntry } from "./memory.ts";
import { isSwipePlan } from "./swipe/lab-tags.ts";
import { sessionDate } from "./session.ts";

export interface AttentionCounts {
  /** Memory entries still awaiting the trader's confirmation. */
  memory_candidates: number | null;
  /** Past-session trades no daily review covers yet. */
  unreviewed_trades: number | null;
  /** Plans whose session has passed with no daily review for their scope. */
  unreviewed_plans: number | null;
  /** Trades with no playbook assigned. */
  untagged_trades: number | null;
  /** Active system-warning signals (archive status, diagnostics). Counted by the caller. */
  system_warnings: number | null;
  /** Sum of the available counts; null only when every count is unavailable. */
  total: number | null;
}

export type AttentionMemoryInput = Pick<MemoryEntry, "status" | "kind" | "evidence" | "confirmed_by" | "archived"> & Partial<Pick<MemoryEntry, "tags">>;

export interface AttentionTradeInput {
  entry_time: string;
  account_id?: string | null;
  practice_session_id?: string | null;
  playbook_id?: string | null;
  is_sample?: boolean;
}

export interface AttentionPlanInput {
  session_date: string;
  account_id?: string | null;
  practice_session_id?: string | null;
  archived?: boolean;
}

export interface AttentionReviewInput {
  session_date: string;
  account_id?: string | null;
  practice_session_id?: string | null;
}

export interface AttentionCountsInput {
  memories?: readonly AttentionMemoryInput[] | null;
  trades?: readonly AttentionTradeInput[] | null;
  plans?: readonly AttentionPlanInput[] | null;
  dailyReviews?: readonly AttentionReviewInput[] | null;
  /** Active system-warning signals, counted by the caller from existing sources. */
  systemWarnings?: number | null;
  /** Current session date (YYYY-MM-DD, lib/session.ts `sessionDate`). "Past" means strictly before it. */
  currentSessionDate: string;
  /** Samples are excluded unless explicitly requested (the review-queue convention). */
  includeSamples?: boolean;
}

interface SessionScopeParts {
  session_date: string;
  account_id: string | null;
  practice_session_id: string | null;
}

/**
 * Coverage, stated once: a daily review covers a session scope when it sits on
 * the same session date, carries the same practice link (both unset for a
 * Trading scope), and is either a whole-day review (`account_id` null — it
 * reviews the entire day) or a review of the scope's own account. Existence is
 * what counts: a draft review is a review under way, so its scope is covered;
 * the bubble is about days nobody has started reviewing, not about drafts.
 */
function reviewCoversScope(review: AttentionReviewInput, scope: SessionScopeParts): boolean {
  if (review.session_date !== scope.session_date) return false;
  if ((review.practice_session_id ?? null) !== scope.practice_session_id) return false;
  return review.account_id == null || review.account_id === scope.account_id;
}

function scopeOfTrade(trade: AttentionTradeInput): SessionScopeParts | null {
  if (!Number.isFinite(Date.parse(trade.entry_time))) return null;
  return {
    session_date: sessionDate(trade.entry_time),
    account_id: trade.account_id ?? null,
    practice_session_id: trade.practice_session_id ?? null,
  };
}

export function computeAttentionCounts(input: AttentionCountsInput): AttentionCounts {
  const includeSamples = input.includeSamples === true;
  const reviews = input.dailyReviews ?? null;
  const covered = (scope: SessionScopeParts): boolean => reviews !== null && reviews.some((review) => reviewCoversScope(review, scope));

  const memory_candidates = input.memories == null
    ? null
    : input.memories.filter((entry) => !entry.archived && !isSwipePlan(entry) && effectiveStatus(entry) === "candidate").length;

  const unreviewed_trades = input.trades == null || reviews === null
    ? null
    : input.trades.filter((trade) => {
        if (!includeSamples && trade.is_sample) return false;
        const scope = scopeOfTrade(trade);
        // A trade whose session has not ended yet is in progress, not waiting:
        // only strictly past sessions count, the same rule as plans below.
        return scope !== null && scope.session_date < input.currentSessionDate && !covered(scope);
      }).length;

  const unreviewed_plans = input.plans == null || reviews === null
    ? null
    : input.plans.filter((plan) => !plan.archived
        && plan.session_date < input.currentSessionDate
        && !covered({
          session_date: plan.session_date,
          account_id: plan.account_id ?? null,
          practice_session_id: plan.practice_session_id ?? null,
        })).length;

  const untagged_trades = input.trades == null
    ? null
    : input.trades.filter((trade) => (includeSamples || !trade.is_sample) && !trade.playbook_id).length;

  const system_warnings = input.systemWarnings ?? null;

  const parts = [memory_candidates, unreviewed_trades, unreviewed_plans, untagged_trades, system_warnings];
  const available = parts.filter((count): count is number => count !== null);
  const total = available.length === 0 ? null : available.reduce((sum, count) => sum + count, 0);

  return { memory_candidates, unreviewed_trades, unreviewed_plans, untagged_trades, system_warnings, total };
}

/** Sum counts for an aggregated bubble (e.g. a primary tab over its section group); null when any part is unknown. */
export function sumAttentionCounts(...counts: readonly (number | null)[]): number | null {
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return total;
}

export interface ArchiveWarningSource {
  state: string;
  missingRecentSessions: number;
  lastJob?: { status: string } | null;
}

/**
 * The discrete warning signals in the archive status the app already fetches
 * (`/api/market-data/status`, lib/market-data/archive.ts). One signal per
 * distinct problem — three missing sessions are one hole, not three bubbles.
 * An unreadable or unconfigured archive yields no signals: unknown is not a
 * warning (the State page already shows its own unavailable state).
 */
export function archiveWarningSignals(status: ArchiveWarningSource | null | undefined): string[] {
  if (!status) return [];
  const signals: string[] = [];
  if (status.state === "failed_job" || status.lastJob?.status === "failed") signals.push("archive_job_failed");
  if (status.missingRecentSessions > 0) signals.push("archive_sessions_missing");
  if (status.state === "no_archive_job") signals.push("archive_no_job_recorded");
  return signals;
}
