// One activity-time policy (W13 P0-1): "when was this work done", used by the Journal timeline, Development
// progress and evidence, and the State day grouping. Pure: no React, no storage.
//
// Activity time is the wall-clock moment of the work, never the market moment. A Practice trade's entry and exit
// times are replayed market times, so they say nothing about the day the trader did the work.
//
// Trade rule, first match wins:
//   1. `recorded_at`  - server-stamped when the trade was created (app and agent writes, W13 onward).
//   2. Legacy Practice-linked trade (no `recorded_at`, linked to a pass by `practice_session_id` or by the pass's
//      `trade_ids`) - its pass's `started_at`, the day the work began.
//   3. Everything else - `exit_time ?? entry_time`.
// Passes use `started_at`; plans `created_at ?? updated_at`; daily reviews and journal entries `recorded_at`;
// drills `answered_at`. Calendar days are America/Chicago.
import type { DailyReview } from "./daily-review.ts";
import type { DrillRecord } from "./drills.ts";
import type { JournalEntry } from "./journal-entries.ts";
import type { PlanningSession } from "./plans.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import type { TradeRecord } from "./trades.ts";

export const ACTIVITY_ZONE = "America/Chicago";

const chicagoDay = new Intl.DateTimeFormat("en-CA", { timeZone: ACTIVITY_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The Chicago calendar date (`YYYY-MM-DD`) of an instant; null when the instant is not a date. */
export function chicagoDate(instant: string | number | Date | null | undefined): string | null {
  if (instant == null) return null;
  const ms = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
  return Number.isFinite(ms) ? chicagoDay.format(ms) : null;
}

/** The instant as an ISO UTC string; null when missing or not a date. */
export function isoInstant(value: string | number | null | undefined): string | null {
  if (value == null) return null;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

type TradeLike = Pick<TradeRecord, "id" | "entry_time"> & { exit_time?: string | null } & { recorded_at?: string | null; practice_session_id?: string | null };
type PassLike = Pick<PracticeSession, "id"> & { started_at?: string | null } & { trade_ids?: readonly string[] };

/** The pass a trade belongs to: by its own link, else by the pass's trade list. Undefined when unlinked or unknown. */
export function passOfTrade<P extends PassLike>(trade: Pick<TradeLike, "id" | "practice_session_id">, passes: readonly P[]): P | undefined {
  return passes.find((pass) => (trade.practice_session_id ? pass.id === trade.practice_session_id : pass.trade_ids?.includes(trade.id) === true));
}

/** When a trade's work was done (ISO UTC). See the trade rule in the file header. */
export function tradeActivityAt(trade: TradeLike, passes: readonly PassLike[] = []): string | null {
  const recorded = isoInstant(trade.recorded_at);
  if (recorded) return recorded;
  const pass = passOfTrade(trade, passes);
  return (pass && isoInstant(pass.started_at)) ?? isoInstant(trade.exit_time) ?? isoInstant(trade.entry_time);
}

export const tradeActivityDay = (trade: TradeLike, passes: readonly PassLike[] = []) => chicagoDate(tradeActivityAt(trade, passes));

export const passActivityAt = (pass: Pick<PracticeSession, "started_at">) => isoInstant(pass.started_at);
export const planActivityAt = (plan: Pick<PlanningSession, "created_at" | "updated_at">) => isoInstant(plan.created_at) ?? isoInstant(plan.updated_at);
export const reviewActivityAt = (review: Pick<DailyReview, "recorded_at">) => isoInstant(review.recorded_at);
export const entryActivityAt = (entry: Pick<JournalEntry, "recorded_at">) => isoInstant(entry.recorded_at);
export const drillActivityAt = (drill: Pick<DrillRecord, "answered_at">) => isoInstant(drill.answered_at);
