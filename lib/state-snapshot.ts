import { accountEnvironment } from "./accounts.ts";
import { chicagoDate, tradeActivityDay } from "./activity-time.ts";
import { computeAttentionCounts, type AttentionCounts } from "./attention-counts.ts";
import type { MemoryEntry } from "./memory.ts";
import { sessionDate } from "./session.ts";

export type StateVisibility = "server" | "device" | "server+device";
export interface StateSection<T> {
  visibility: StateVisibility;
  availability: "available" | "unavailable";
  value: T | null;
  reason?: string;
  unavailable_fields?: Record<string, string>;
}

export interface MogMineStateSnapshot {
  version: "mogmine.state.v1";
  as_of: string;
  identity: { owner_user_id: string; email: string | null; fingerprint: string; key: { token_id: string; scopes: string[] } | null };
  today: {
    /** Actual activity date: the America/Chicago calendar day (docs/35 §3). Groups workload: Practice, Lab. */
    activity_date: string;
    /** Market session date: rolls at 17:00 America/Chicago (docs/35 §3). Groups performance: Trading, plans, reviews. */
    ct_session_date: string; rollover: string;
    /** Which clock groups each section, so the two dates above are never conflated. */
    clocks: { trading: "session"; plans: "session"; reviews: "session"; practice: "activity"; lab: "activity" };
    plans: StateSection<{ trading: number; practice: number }>;
    trading: StateSection<{ trades: number; open_trades: number; pnl_cents: number | null }>;
    practice: StateSection<{ passes_touched: number; linked_trades: number }>;
    lab: StateSection<{ projects_touched: number; runs: number | null }>;
    reviews: StateSection<{ trading: number; practice: number; completed: number }>;
  };
  settings: {
    effective_fixed_r_cents: number | null; r_source: "account" | "preference" | "unavailable";
    chart: StateSection<{ vwap_anchor: string; vwap_bands: string; ema_200: boolean; level_labels: string; time_zone: string }>;
  };
  data_health: {
    archive: StateSection<{ state: string; covered_sessions: number; newest_bar: string | null }>;
    levels: StateSection<{ count: number }>;
    sync: StateSection<{ last_sync: string | null }>;
  };
  loose_ends: { unreviewed_trades: number | null; untagged_trades: number | null; open_practice_passes: number | null; unfinished_reviews: number | null; plans_without_trades: number | null; unresolved_links: number | null };
  /** Wave 25 Lane E: the nav-badge counts (lib/attention-counts.ts). Definitions differ from loose_ends on
   * purpose: unreviewed here means no daily review covers the trade's session, untagged means no playbook. */
  attention: AttentionCounts;
}

export interface StateBuilderInput {
  owner_user_id: string; email?: string | null; key?: { token_id: string; scopes: readonly string[] } | null; nowMs?: number;
  accounts?: readonly { id: string; r_size_cents?: number | null; environment?: string; mode?: string }[];
  trades?: readonly { id: string; account_id: string | null; status: string; review_status?: string; quick_tags?: readonly string[]; entry_time: string; exit_time?: string | null; recorded_at?: string | null; pnl_cents?: number | null; practice_session_id?: string | null; playbook_id?: string | null; is_sample?: boolean }[];
  plans?: readonly { id: string; session_date: string; account_id?: string | null; practice_session_id?: string | null; archived?: boolean }[];
  reviews?: readonly { id: string; session_date: string; account_id?: string | null; practice_session_id?: string | null; status?: string }[];
  memories?: readonly Pick<MemoryEntry, "status" | "kind" | "evidence" | "confirmed_by" | "archived">[] | null;
  /** Active system-warning signals (archive status + diagnostics), counted by the caller; null when unknown. */
  attention_warnings?: number | null;
  practice_sessions?: readonly { id: string; status: string; updated_at: string; started_at?: string; trade_ids?: readonly string[]; review_id?: string | null; plan_id?: string | null }[];
  lab_projects?: readonly { updated_at: string; status: string; pinned_run_ids?: readonly string[] }[];
  prefs?: { riskBudgetUsd: number; writeAccountByWorkspace?: { trading?: string | null }; vwapAnchor: string; vwapBands: string; ema200: boolean; levelLabels: string; timeZone: string } | null;
  archive?: { state: string; coveredSessions: number; newestBarIso: string | null } | null;
  levels?: number | null;
}

const unavailable = <T>(visibility: StateVisibility, reason: string): StateSection<T> => ({ visibility, availability: "unavailable", value: null, reason });
const available = <T>(visibility: StateVisibility, value: T, unavailableFields?: Record<string, string>): StateSection<T> => ({ visibility, availability: "available", value, ...(unavailableFields ? { unavailable_fields: unavailableFields } : {}) });

function fingerprint(owner: string): string {
  let hash = 2166136261;
  for (const character of owner) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return `owner-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function buildMogMineStateSnapshot(input: StateBuilderInput): MogMineStateSnapshot {
  const now = input.nowMs ?? Date.now();
  // Two clocks, kept explicit (docs/35 §3): the market session date groups trading performance, plans and reviews;
  // the actual activity date (Chicago calendar day, lib/activity-time.ts) groups workload — Practice and Lab.
  // Neither replaces the other; during evening Globex they differ, and the snapshot says which count uses which.
  const date = sessionDate(now);
  const activityDate = chicagoDate(now);
  const accountById = new Map(input.accounts?.map((account) => [account.id, account]));
  const onPracticeAccount = (id: string | null) => id ? accountEnvironment(accountById.get(id)) === "practice" : false;
  const sessionTrades = input.trades?.filter((trade) => sessionDate(trade.entry_time) === date) ?? [];
  const activityTrades = input.trades?.filter((trade) => tradeActivityDay(trade, input.practice_sessions ?? []) === activityDate) ?? [];
  const tradingTrades = sessionTrades.filter((trade) => !onPracticeAccount(trade.account_id));
  const pricedTrading = tradingTrades.filter((trade) => trade.pnl_cents != null);
  const todayPlans = input.plans?.filter((plan) => plan.session_date === date) ?? [];
  const todayReviews = input.reviews?.filter((review) => review.session_date === date) ?? [];
  const touchedPasses = input.practice_sessions?.filter((pass) => chicagoDate(pass.updated_at) === activityDate) ?? [];
  const touchedProjects = input.lab_projects?.filter((project) => chicagoDate(project.updated_at) === activityDate) ?? [];
  const selectedAccount = input.accounts?.find((account) => account.id === input.prefs?.writeAccountByWorkspace?.trading);
  const fixedR = selectedAccount?.r_size_cents ?? (input.prefs ? Math.round(input.prefs.riskBudgetUsd * 100) : null);
  const linkedPlanIds = new Set(input.practice_sessions?.flatMap((pass) => pass.plan_id ? [pass.plan_id] : []) ?? []);
  const planIds = new Set(input.plans?.map((plan) => plan.id) ?? []);
  const reviewIds = new Set(input.reviews?.map((review) => review.id) ?? []);
  const unresolvedLinks = input.practice_sessions?.reduce((count, pass) => count
    + (pass.plan_id && !planIds.has(pass.plan_id) ? 1 : 0)
    + (pass.review_id && !reviewIds.has(pass.review_id) ? 1 : 0), 0) ?? null;

  const attention = computeAttentionCounts({
    memories: input.memories ?? null,
    trades: input.trades ?? null,
    plans: input.plans ?? null,
    dailyReviews: input.reviews ?? null,
    systemWarnings: input.attention_warnings ?? null,
    currentSessionDate: date,
  });

  return {
    version: "mogmine.state.v1", as_of: new Date(now).toISOString(),
    identity: { owner_user_id: input.owner_user_id, email: input.email ?? null, fingerprint: fingerprint(input.owner_user_id), key: input.key ? { token_id: input.key.token_id, scopes: [...input.key.scopes] } : null },
    today: {
      activity_date: activityDate ?? date, ct_session_date: date, rollover: "17:00 America/Chicago",
      clocks: { trading: "session", plans: "session", reviews: "session", practice: "activity", lab: "activity" },
      plans: input.plans && input.accounts ? available("server+device", { trading: todayPlans.filter((plan) => !plan.practice_session_id && !onPracticeAccount(plan.account_id ?? null)).length, practice: todayPlans.filter((plan) => !!plan.practice_session_id || onPracticeAccount(plan.account_id ?? null)).length }) : unavailable("server+device", "Plans could not be read from the journal server."),
      trading: input.trades && input.accounts ? available("server+device", { trades: tradingTrades.length, open_trades: tradingTrades.filter((trade) => trade.status === "open").length, pnl_cents: pricedTrading.length ? pricedTrading.reduce((sum, trade) => sum + (trade.pnl_cents ?? 0), 0) : null }) : unavailable("server+device", "Trading accounts or trades could not be read from the journal server."),
      practice: input.practice_sessions && input.trades ? available("server+device", { passes_touched: touchedPasses.length, linked_trades: activityTrades.filter((trade) => !!trade.practice_session_id).length }) : unavailable("server+device", "Practice passes or trades could not be read from the journal server."),
      lab: input.lab_projects ? available("server+device", { projects_touched: touchedProjects.length, runs: null }, { runs: "Strategy Lab runs are stored on this device and are not visible to this server read." }) : unavailable("server+device", "Strategy Lab projects could not be read from the journal server."),
      reviews: input.reviews ? available("server+device", { trading: todayReviews.filter((review) => !review.practice_session_id).length, practice: todayReviews.filter((review) => !!review.practice_session_id).length, completed: todayReviews.filter((review) => review.status === "done").length }) : unavailable("server+device", "Reviews could not be read from the journal server."),
    },
    settings: {
      effective_fixed_r_cents: fixedR,
      r_source: fixedR == null ? "unavailable" : selectedAccount?.r_size_cents != null ? "account" : "preference",
      chart: input.prefs ? available("server+device", { vwap_anchor: input.prefs.vwapAnchor, vwap_bands: input.prefs.vwapBands, ema_200: input.prefs.ema200, level_labels: input.prefs.levelLabels, time_zone: input.prefs.timeZone }) : unavailable("server+device", "Chart and session preferences have not been saved or could not be read."),
    },
    data_health: {
      archive: input.archive ? available("server", { state: input.archive.state, covered_sessions: input.archive.coveredSessions, newest_bar: input.archive.newestBarIso }) : unavailable("server", "Archive health could not be checked by the server."),
      levels: input.levels == null ? unavailable("server", "Session levels require a symbol-specific calculation and are not part of this aggregate read.") : available("server", { count: input.levels }),
      sync: unavailable("device", "Device sync status is private to this browser and is not visible to the server."),
    },
    loose_ends: {
      unreviewed_trades: input.trades ? input.trades.filter((trade) => trade.review_status !== "reviewed").length : null,
      untagged_trades: input.trades ? input.trades.filter((trade) => !trade.quick_tags?.length).length : null,
      open_practice_passes: input.practice_sessions ? input.practice_sessions.filter((pass) => pass.status === "active" || pass.status === "paused").length : null,
      unfinished_reviews: input.reviews ? input.reviews.filter((review) => review.status !== "done").length : null,
      plans_without_trades: input.plans ? input.plans.filter((plan) => !linkedPlanIds.has(plan.id) && !input.trades?.some((trade) => trade.account_id === plan.account_id && sessionDate(trade.entry_time) === plan.session_date)).length : null,
      unresolved_links: unresolvedLinks,
    },
    attention,
  };
}
