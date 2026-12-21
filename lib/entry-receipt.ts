// Nerdout 21: the entry receipt — what Mog can honestly say when a trader is in a
// trade and not sure why. Pure: invented-data tested, no storage, no UI.
//
// Three boxes, kept separate (never merged into a manufactured reason):
//   1. before_entry — the plan as it stood at entry (planStateAsOf). The only
//      box with a trustworthy clock, and only for live trades.
//   2. time_unknown — what is written on the trade itself: playbook tag,
//      thesis, checklist, first stop. None of these carry a trustworthy time:
//      updateTrade stamps nothing, and initial_stop_set_at is defaulted to the
//      entry time by two write paths, so it is not a witness either.
//   3. nothing recorded — said plainly when boxes 1 and 2 are both empty.
//
// The playbook tag's timing is bounded, not guessed: the trade's server
// creation time (recorded_at) and the tagged playbook version's creation
// time are both lower bounds on when the tag was made. If either is after
// entry, the tag was made after entry for certain. Otherwise: unknown.
// No "before entry" claim is ever made for the tag.
//
// Practice trades are refused: their entry time is replayed market time
// while plan and version stamps are wall-clock (lib/activity-time.ts), so
// the two clocks cannot be compared.
//
// "What matters now" comes only from box 1: the plan's written invalidation
// as of entry. If none was written, the receipt says so.
import { planStateAsOf } from "./plans.ts";
import type { PlanIntentions, PlanningSession } from "./plans.ts";
import type { PlaybookVersion } from "./playbooks.ts";
import { adherence } from "./trades.ts";
import type { TradeRecord } from "./trades.ts";

export interface EntryReceiptBeforeEntry {
  /** The trade's playbook was on the plan's watch list as of entry. Null when the trade has no playbook. */
  watched: boolean | null;
  observations: string;
  intentions: PlanIntentions | null;
}

export interface EntryReceiptTimeUnknown {
  playbook_id: string | null;
  playbook_version: number | null;
  thesis: string;
  /** `followed/total` from the trade's checklist seal. Null without a checklist. */
  rules: { followed: number; total: number } | null;
  initial_stop_price: number | null;
  /** Carried for completeness; may be a default copy of the entry time — never proof the stop was set then. */
  initial_stop_set_at: string | null;
}

/** after_entry: proven by a lower bound. unknown: no bound proves it (never upgraded to "before"). */
export type TagTiming = "after_entry" | "unknown";

export type EntryReceipt =
  | { kind: "refused_practice"; trade_id: string; reason: string }
  | {
      kind: "receipt";
      trade_id: string;
      entry_time: string;
      before_entry: EntryReceiptBeforeEntry | null;
      time_unknown: EntryReceiptTimeUnknown;
      /** Timing of the playbook tag only; see the header for the bound argument. */
      tag_timing: TagTiming;
      /** True when nothing was written before entry and nothing is written on the trade. */
      reason_unrecorded: boolean;
      /** The plan's written invalidation as of entry, or null when none was written. */
      invalidation: string | null;
    };

type ReceiptTrade = Pick<
  TradeRecord,
  | "id"
  | "entry_time"
  | "playbook_id"
  | "playbook_version"
  | "pre_trade_thesis"
  | "checklist_state"
  | "initial_stop_price"
  | "initial_stop_set_at"
  | "recorded_at"
  | "practice_session_id"
>;

/**
 * Build the receipt for one trade. `plan` is the session plan to read as of
 * entry (null when there is none). `playbookVersions` is the version history
 * of the trade's playbook, used only for the tag-timing bound.
 */
export function entryReceipt(
  trade: ReceiptTrade,
  plan: PlanningSession | null,
  playbookVersions: readonly PlaybookVersion[] = [],
): EntryReceipt {
  if (trade.practice_session_id) {
    return {
      kind: "refused_practice",
      trade_id: trade.id,
      reason:
        "Practice trade: its entry time is replayed market time and the plan clock is wall time, so no honest before/after receipt can be made.",
    };
  }
  const entryMs = Date.parse(trade.entry_time);
  const state = plan && Number.isFinite(entryMs) ? planStateAsOf(plan, entryMs) : null;
  const before_entry: EntryReceiptBeforeEntry | null = state
    ? {
        watched: trade.playbook_id ? state.watch_playbook_ids.includes(trade.playbook_id) : null,
        observations: state.observations,
        intentions: state.intentions ?? null,
      }
    : null;

  const seal = adherence(trade);
  const time_unknown: EntryReceiptTimeUnknown = {
    playbook_id: trade.playbook_id,
    playbook_version: trade.playbook_version ?? null,
    thesis: trade.pre_trade_thesis,
    rules: seal && { followed: seal.followed, total: seal.total },
    initial_stop_price: trade.initial_stop_price,
    initial_stop_set_at: trade.initial_stop_set_at,
  };

  // Provable-after bound: either lower bound landing after entry proves the
  // tag was made after entry. Anything else stays unknown.
  let tag_timing: TagTiming = "unknown";
  if (trade.playbook_id && Number.isFinite(entryMs)) {
    const recordedMs = trade.recorded_at ? Date.parse(trade.recorded_at) : NaN;
    const version = playbookVersions.find(
      (v) => v.playbook_id === trade.playbook_id && v.version === trade.playbook_version,
    );
    const versionMs = version ? Date.parse(version.created_at) : NaN;
    if (recordedMs > entryMs || versionMs > entryMs) tag_timing = "after_entry";
  }

  const invalidation = before_entry?.intentions?.invalidation?.trim() ? before_entry.intentions.invalidation : null;
  const box2Empty =
    !time_unknown.playbook_id && !time_unknown.thesis.trim() && !time_unknown.rules && time_unknown.initial_stop_price == null;
  return {
    kind: "receipt",
    trade_id: trade.id,
    entry_time: trade.entry_time,
    before_entry,
    time_unknown,
    tag_timing,
    reason_unrecorded: before_entry === null && box2Empty,
    invalidation,
  };
}
