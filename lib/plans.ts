// Pure planning-session model (PS-1, docs/24 §2, proposal OD-51).
// Local-first per docs/22: planning sessions are stored in `mogmine-plans-v1`.
// Every record has `user_id` (Invariant 7).
// Edits after `anchor_time_utc` are marked after the fact, so reviews never treat them as
// a plan that existed before the trade (docs/24 §2, LV-15).

import { DEFAULT_OWNER_USER_ID, specFor, toTicks } from "./trades.ts";
import type { PlanAttachment, PlanScopeKind } from "./plan-attachments.ts";

export type PlanPreset =
  | "pre_globex"
  | "pre_market"
  | "pre_power_hour"
  | "pre_moc"
  | "pre_gap_fill";

export interface PlanPresetSpec {
  preset: PlanPreset;
  name: string;
  /** Clock target in Central Time (CT), or null for event-based presets. */
  beforeCt: string | null;
  /** Typical anchor hour in America/Chicago (CT). */
  anchorHourCt: number | null;
  anchorMinuteCt: number | null;
  notes: string;
}

export const PLAN_PRESETS: readonly PlanPresetSpec[] = [
  {
    preset: "pre_globex",
    name: "Pre-Globex",
    beforeCt: "17:00",
    anchorHourCt: 17,
    anchorMinuteCt: 0,
    notes: "Opens the next session_date (B-20)",
  },
  {
    preset: "pre_market",
    name: "Pre-market (New York)",
    beforeCt: "08:30",
    anchorHourCt: 8,
    anchorMinuteCt: 30,
    notes: "The main markup of 12 §1",
  },
  {
    preset: "pre_power_hour",
    name: "Pre-power hour",
    beforeCt: "14:00",
    anchorHourCt: 14,
    anchorMinuteCt: 0,
    notes: "Heading into final hour",
  },
  {
    preset: "pre_moc",
    name: "Pre-MOC",
    beforeCt: "14:50",
    anchorHourCt: 14,
    anchorMinuteCt: 50,
    notes: "MOC imbalances publish at 15:50 ET",
  },
  {
    preset: "pre_gap_fill",
    name: "Pre-gap fill",
    beforeCt: null,
    anchorHourCt: null,
    anchorMinuteCt: null,
    notes: "Event, not a clock time. No anchor time",
  },
];

export function planPresetSpec(preset: string): PlanPresetSpec | null {
  return PLAN_PRESETS.find((p) => p.preset === preset) ?? null;
}

export type PlannedLevelKind = "level" | "zone_low" | "zone_high";

export interface PlannedLevel {
  id: string;
  price_ticks: number;
  price: number;
  label: string;
  kind: PlannedLevelKind;
  note?: string;
}

/** Optional structured intentions (RM-P7). Never required; each field is trimmed text, empty omitted. */
export interface PlanIntentions {
  thesis?: string;
  invalidation?: string;
  targets?: string;
  management?: string;
  risk?: string;
}

export const INTENTION_KEYS = ["thesis", "invalidation", "targets", "management", "risk"] as const;
export const INTENTION_LABELS: Record<(typeof INTENTION_KEYS)[number], string> = {
  thesis: "Thesis", invalidation: "Invalidation", targets: "Targets", management: "Management", risk: "Risk",
};

export interface PlanRevision {
  id: string;
  saved_at: string; // ISO UTC
  after_the_fact: boolean;
  observations: string;
  bias?: "bullish" | "bearish" | "neutral" | null;
  watch_playbook_ids: readonly string[];
  levels: readonly PlannedLevel[];
  intentions?: PlanIntentions;
  /** Whether the plan was archived before this edit. Absent on revisions saved before this was recorded. */
  archived?: boolean;
}

export interface SessionScope {
  session_date: string;
  account_id?: string | null;
  practice_session_id?: string | null;
}

type ScopeLinks = Omit<SessionScope, "session_date">;

function isScopeId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.trim() === id;
}

/** Missing legacy links stay unset. Invalid links must never broaden a scope. */
export function normalizeSessionScope(scope: SessionScope): Required<SessionScope> | null {
  const { session_date, account_id = null, practice_session_id = null } = scope;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session_date)) return null;
  const time = Date.parse(session_date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== session_date) return null;
  if (account_id !== null && !isScopeId(account_id)) return null;
  if (practice_session_id !== null && (account_id === null || !isScopeId(practice_session_id))) return null;
  return { session_date, account_id, practice_session_id };
}

export function sessionScopeKey(scope: SessionScope): string {
  return JSON.stringify([scope.session_date, scope.account_id ?? null, scope.practice_session_id ?? null]);
}

/** A date can contain several checkpoints. IDs identify checkpoints within their exact scope. */
export function plansInSessionScope(plans: readonly PlanningSession[], scope: SessionScope): PlanningSession[] {
  const normalized = normalizeSessionScope(scope);
  if (!normalized?.account_id) return [];
  const key = sessionScopeKey(normalized);
  return plans.filter((plan) => !plan.archived && sessionScopeKey(plan) === key);
}

export interface PlanningSession extends SessionScope {
  id: string;
  user_id: string;
  session_date: string; // YYYY-MM-DD
  /**
   * The instrument the levels were marked on (`MES`, `MNQ`), PS-3. Levels are drawn only on a chart of
   * the same instrument (OD-15, docs/24 §3). Optional: a plan without one is never drawn on a chart.
   */
  symbol?: string;
  name: string;
  preset: PlanPreset | null;
  /** ISO UTC timestamp representing the planned start/cutoff time. */
  anchor_time_utc: string | null;
  created_at: string; // ISO UTC
  updated_at: string; // ISO UTC
  observations: string;
  bias?: "bullish" | "bearish" | "neutral" | null;
  watch_playbook_ids: readonly string[];
  levels: readonly PlannedLevel[];
  intentions?: PlanIntentions;
  /** Revision history tracking every edit. */
  revisions: readonly PlanRevision[];
  archived?: boolean;
  /** PS-4: the one lesson the after-session review carries to the next session. Not part of the plan, so no revision. */
  lesson?: string;
  /** Optional scope kind for shared prep vs account intentions vs practice passes. */
  scope_kind?: PlanScopeKind;
  /** Optional chart screenshots / attachments. */
  attachments?: readonly PlanAttachment[];
}

export const PLAN_LIMITS = {
  name: 60,
  observations: 4000,
  label: 40,
  note: 200,
  maxLevels: 30,
  lesson: 280,
  intention: 2000,
} as const;

export function isAfterTheFact(savedAtUtc: string, anchorTimeUtc: string | null | undefined): boolean {
  if (!anchorTimeUtc) return false;
  const saved = Date.parse(savedAtUtc);
  const anchor = Date.parse(anchorTimeUtc);
  if (!Number.isFinite(saved) || !Number.isFinite(anchor)) return false;
  return saved > anchor;
}

export function createPlannedLevel(input: {
  id?: string;
  price: number;
  symbol: string;
  label: string;
  kind?: PlannedLevelKind;
  note?: string;
}): PlannedLevel | null {
  const spec = specFor(input.symbol);
  if (!spec || !Number.isFinite(input.price)) return null;
  const ticks = toTicks(input.price, input.symbol);
  if (ticks == null) return null;
  const label = typeof input.label === "string" ? input.label.trim().slice(0, PLAN_LIMITS.label) : "";
  if (!label) return null;
  const kind: PlannedLevelKind =
    input.kind === "zone_low" || input.kind === "zone_high" ? input.kind : "level";
  const note = typeof input.note === "string" ? input.note.trim().slice(0, PLAN_LIMITS.note) : undefined;
  return {
    id: input.id && typeof input.id === "string" ? input.id.trim() : `plv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    price_ticks: ticks,
    price: Number((ticks * spec.tickSize).toFixed(4)),
    label,
    kind,
    ...(note ? { note } : {}),
  };
}

/** A new planning session as the plan sheet saves it: owner id (Invariant 7) and instrument (PS-3, OD-15). */
export function newPlanningSession(input: Pick<PlanningSession,
  "id" | "session_date" | "name" | "preset" | "anchor_time_utc" | "observations" | "bias" | "watch_playbook_ids" | "levels"
> & ScopeLinks & { symbol: string; now: string }): PlanningSession {
  const { now, symbol, ...rest } = input;
  if (!normalizeSessionScope(rest)) throw new Error("Invalid planning session scope");
  return {
    ...rest,
    user_id: DEFAULT_OWNER_USER_ID,
    symbol: symbol.toUpperCase(),
    created_at: now,
    updated_at: now,
    revisions: [],
  };
}

/** Revisions in the order they were saved, split at `asOf`. An edit saved at exactly `asOf` had not yet taken effect then. */
function splitRevisions(plan: PlanningSession, asOf: number) {
  const ordered = [...plan.revisions].sort((a, b) => Date.parse(a.saved_at) - Date.parse(b.saved_at));
  return {
    before: ordered.filter((revision) => Date.parse(revision.saved_at) < asOf),
    after: ordered.filter((revision) => Date.parse(revision.saved_at) >= asOf),
  };
}

/** The revision whose snapshot holds the plan as it stood at `asOf`. Null when the current plan was already in force. */
export function revisionAsOf(plan: PlanningSession, asOf: number): PlanRevision | null {
  return splitRevisions(plan, asOf).after[0] ?? null;
}

export type PlanVisibility = "active" | "archived" | "unknown";

/**
 * Whether the plan was archived at `asOf`, at the same cutoff as `planStateAsOf`. Null when it was created after `asOf`.
 * `unknown` means the record shows the plan was archived but not when, so it may or may not have been in force at `asOf`.
 * `updated_at` is never read as an archive time. A plan with no sign of ever being archived is `active`.
 */
export function planVisibilityAsOf(plan: PlanningSession, asOf: number): PlanVisibility | null {
  if (!(Date.parse(plan.created_at) <= asOf)) return null;
  const { before, after } = splitRevisions(plan, asOf);
  const recorded = [...after.map((revision) => revision.archived), plan.archived === true];
  const first = recorded.findIndex((archived) => archived !== undefined);
  if (!recorded[first]) return "active";
  // Archived at `asOf` only when the state at `asOf` was itself recorded and an earlier edit had set it.
  return first === 0 && before.length > 0 ? "archived" : "unknown";
}

/**
 * The plan's levels, watch list, bias and observations as they stood at `asOf` (PS-3, PS-4, B-14). Each
 * revision holds what its edit replaced, so the first revision saved at or after `asOf` is the state at
 * that moment: an edit saved at exactly `asOf` had not yet taken effect then. Null when the plan was
 * created after `asOf`.
 */
export function planStateAsOf(plan: PlanningSession, asOf: number): Pick<PlanRevision, "levels" | "watch_playbook_ids" | "bias" | "observations" | "intentions"> | null {
  if (!(Date.parse(plan.created_at) <= asOf)) return null;
  const state = revisionAsOf(plan, asOf) ?? plan;
  return { levels: state.levels, watch_playbook_ids: state.watch_playbook_ids, bias: state.bias ?? null, observations: state.observations, ...(state.intentions ? { intentions: state.intentions } : {}) };
}
