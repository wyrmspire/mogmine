// W12 journal: where a record lives in the app (canonical link targets) and which recent records an entry can link to.
// Pure: no React, no storage. Plans have no deep link of their own, so they open their day's review.
import type { DailyReview } from "./daily-review.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import type { RecordRef } from "./record-ref.ts";
import type { TradeRecord } from "./trades.ts";

export const tradeHref = (id: string) => `/trades/${encodeURIComponent(id)}`;
export const reviewDayHref = (date: string) => `/review/day/${date}`;
export const planHref = (sessionDate: string, id: string) => `${reviewDayHref(sessionDate)}#plan-${encodeURIComponent(id)}`;
export const entryHref = (id: string) => `/journal#entry-${encodeURIComponent(id)}`;
export const PRACTICE_HREF = "/practice";
export const LAB_HREF = "/strategy-lab";

export interface LinkCandidate { ref: RecordRef; label: string; at: string }
export interface LinkCandidateInput {
  trades?: readonly TradeRecord[];
  plans?: readonly PlanningSession[];
  reviews?: readonly DailyReview[];
  practiceSessions?: readonly PracticeSession[];
}

/** The newest records an entry can link to, newest first, `perType` of each kind. */
export function linkCandidates(input: LinkCandidateInput, perType = 5): LinkCandidate[] {
  const newest = (list: LinkCandidate[]) => list.sort((a, b) => b.at.localeCompare(a.at) || a.ref.id.localeCompare(b.ref.id)).slice(0, perType);
  return [
    ...newest((input.trades ?? []).map((t) => ({ ref: { type: "trades" as const, id: t.id }, label: `Trade · ${t.symbol} ${t.direction}`, at: t.exit_time ?? t.entry_time }))),
    ...newest((input.plans ?? []).map((p) => ({ ref: { type: "plans" as const, id: p.id }, label: `Plan · ${p.name || "Trading plan"}`, at: p.created_at }))),
    ...newest((input.reviews ?? []).map((r) => ({ ref: { type: "daily_reviews" as const, id: r.id }, label: `Review · ${r.session_date}`, at: r.recorded_at }))),
    ...newest((input.practiceSessions ?? []).map((s) => ({ ref: { type: "practice_sessions" as const, id: s.id }, label: `Pass · ${s.title}`, at: s.updated_at }))),
  ];
}

/** Link target for a ref when the record is in the given lookups; otherwise the section that holds that kind of record. */
export function refHref(ref: RecordRef, input: LinkCandidateInput = {}): string | null {
  switch (ref.type) {
    case "trades": return tradeHref(ref.id);
    case "plans": { const plan = input.plans?.find((p) => p.id === ref.id); return plan ? planHref(plan.session_date, plan.id) : "/"; }
    case "daily_reviews": { const review = input.reviews?.find((r) => r.id === ref.id); return review ? reviewDayHref(review.session_date) : "/review"; }
    case "practice_sessions": return PRACTICE_HREF;
    case "lab_projects": return LAB_HREF;
    case "playbooks": return "/playbooks";
    case "journal_entries": return entryHref(ref.id);
    default: return null;
  }
}
