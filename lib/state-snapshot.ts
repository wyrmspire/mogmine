import { sessionDate } from "./session.ts";

export type StateAvailability = "available" | "unavailable";
export interface StateSection<T> { visibility: "server" | "device" | "server+device"; availability: StateAvailability; value: T | null; reason?: string; }
export interface MogMineStateSnapshot {
  version: "mogmine.state.v1"; as_of: string;
  identity: { owner_user_id: string; email: string | null; fingerprint: string; key: { token_id: string; scopes: string[] } | null };
  today: { ct_session_date: string; rollover: string; trading: StateSection<{ trades: number; open_trades: number; pnl_cents: number | null }>; practice: StateSection<{ sessions: number; work_items: number }>; lab: StateSection<{ projects: number; runs: number }>; reviews: StateSection<{ daily: number; trade_reviews: number }> };
  settings: { effective_fixed_r_cents: number | null; r_source: "account" | "preference" | "unavailable"; chart: StateSection<{ symbol: string; timeframe: string }> };
  data_health: { archive: StateSection<{ state: string; covered_sessions: number; newest_bar: string | null }>; levels: StateSection<{ count: number }>; sync: StateSection<{ last_sync: string | null }> };
  loose_ends: { unreviewed_trades: number | null; untagged_trades: number | null; open_practice_passes: number | null; unfinished_reviews: number | null; plans_without_trades: number | null; unresolved_links: number | null };
}

export interface StateBuilderInput {
  owner_user_id: string; email?: string | null; key?: { token_id: string; scopes: readonly string[] } | null; nowMs?: number;
  accounts?: readonly { id: string; r_size_cents?: number | null; environment?: string }[]; trades?: readonly { account_id: string | null; status: string; review_status?: string; quick_tags?: readonly string[]; entry_time: string; exit_time?: string | null; risk_cents?: number | null }[];
  practice?: { sessions?: readonly unknown[]; work_items?: readonly unknown[] }; lab?: { projects?: readonly unknown[]; runs?: readonly unknown[] }; reviews?: { daily?: readonly unknown[]; trade_reviews?: readonly unknown[] };
  plans?: readonly { session_date?: string; trade_ids?: readonly string[] }[]; archive?: { state: string; coveredSessions: number; newestBarIso: string | null } | null; levels?: number | null; syncAt?: string | null; fixedR?: number | null; rSource?: "account" | "preference";
}

const unavailable = <T>(visibility: StateSection<T>["visibility"], reason = "This source is not available."): StateSection<T> => ({ visibility, availability: "unavailable", value: null, reason });
const available = <T>(visibility: StateSection<T>["visibility"], value: T): StateSection<T> => ({ visibility, availability: "available", value });
function fingerprint(owner: string): string { let h = 2166136261; for (const c of owner) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return `owner-${(h >>> 0).toString(16).padStart(8, "0")}`; }

export function buildMogMineStateSnapshot(input: StateBuilderInput): MogMineStateSnapshot {
  const now = input.nowMs ?? Date.now(); const trades = input.trades; const date = sessionDate(now); const todayTrades = trades?.filter((t) => sessionDate(t.entry_time) === date) ?? [];
  const scoped = input.accounts && trades ? available("server+device", { trades: todayTrades.length, open_trades: todayTrades.filter((t) => t.status === "open").length, pnl_cents: todayTrades.every((t) => t.risk_cents == null) ? null : todayTrades.reduce((n, t) => n + (t.risk_cents ?? 0), 0) }) : unavailable("server+device");
  const review = input.reviews ? available("server+device", { daily: input.reviews.daily?.length ?? 0, trade_reviews: input.reviews.trade_reviews?.length ?? 0 }) : unavailable("server+device");
  return { version: "mogmine.state.v1", as_of: new Date(now).toISOString(), identity: { owner_user_id: input.owner_user_id, email: input.email ?? null, fingerprint: fingerprint(input.owner_user_id), key: input.key ? { token_id: input.key.token_id, scopes: [...input.key.scopes] } : null }, today: { ct_session_date: date, rollover: "17:00 America/Chicago", trading: scoped, practice: input.practice ? available("device", { sessions: input.practice.sessions?.length ?? 0, work_items: input.practice.work_items?.length ?? 0 }) : unavailable("device"), lab: input.lab ? available("device", { projects: input.lab.projects?.length ?? 0, runs: input.lab.runs?.length ?? 0 }) : unavailable("device"), reviews: review }, settings: { effective_fixed_r_cents: input.fixedR ?? null, r_source: input.fixedR == null ? "unavailable" : (input.rSource ?? "account"), chart: available("device", { symbol: "MES", timeframe: "1m" }) }, data_health: { archive: input.archive ? available("server", { state: input.archive.state, covered_sessions: input.archive.coveredSessions, newest_bar: input.archive.newestBarIso }) : unavailable("server"), levels: input.levels == null ? unavailable("server") : available("server", { count: input.levels }), sync: input.syncAt ? available("device", { last_sync: input.syncAt }) : unavailable("device") }, loose_ends: { unreviewed_trades: trades ? trades.filter((t) => t.review_status !== "reviewed").length : null, untagged_trades: trades ? trades.filter((t) => !(t.quick_tags?.length)).length : null, open_practice_passes: input.practice ? 0 : null, unfinished_reviews: input.reviews ? 0 : null, plans_without_trades: input.plans ? input.plans.filter((p) => !(p.trade_ids?.length)).length : null, unresolved_links: null } };
}
