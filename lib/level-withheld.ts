// Why a candle level is withheld on a trade chart (docs/12 §5 "missing-level warnings show at every preset";
// docs/24 §5 "extremes need whole bars through the cutoff"; OD-55). Pure, no I/O. The rule stays strict: this
// module only names what is withheld and why, in a short form the View menu can show.
import { levelLabel } from "./levels.ts";
import type { ComputedLevelType } from "./levels.ts";

export type WithheldReason = "gaps" | "no-bars" | "not-loaded" | "needs-1m" | "not-yet" | "no-settlement";

export interface WithheldLevel {
  key: ComputedLevelType;
  reason: WithheldReason;
  /** Which window the level reads. */
  window: "prior session" | "prior RTH" | "overnight" | "week" | "prior 14 sessions" | "last 1H bar" | "last 4H bar";
  /** Bars the window expected but Yahoo did not serve (for `gaps`). */
  missingBars: number;
}

interface Coverage { expectedBars: number; presentBars: number; complete: boolean }

export interface LevelCoverage {
  previous: Coverage;
  rth: Coverage;
  overnight: Coverage;
  /** Monday to the trade's session, in order. */
  week: readonly Coverage[];
  /** ADR history coverage (docs/12 LV-04). Absent on surfaces that never load the history. */
  adr?: AdrCoverage;
  /** Last completed 1H / 4H bucket coverage. Absent on surfaces that never load them. */
  h1?: Coverage;
  h4?: Coverage;
}

/** How much of the 14-session ADR history (docs/12 LV-04) the loaded bars cover. */
export interface AdrCoverage {
  sessionsExpected: number;
  sessionsComplete: number;
  expectedBars: number;
  presentBars: number;
  complete: boolean;
}

const WINDOW: Record<string, WithheldLevel["window"]> = {
  pdh_globex: "prior session", pdl_globex: "prior session", pdh_rth: "prior RTH", pdl_rth: "prior RTH",
  rth_open: "prior RTH",
  rth_close: "prior RTH", globex_open: "overnight", onh: "overnight", onl: "overnight",
  week_high: "week", week_low: "week",
  h1_high: "last 1H bar", h1_low: "last 1H bar", h4_high: "last 4H bar", h4_low: "last 4H bar",
};

function fromWindow(coverage: Coverage): Pick<WithheldLevel, "reason" | "missingBars"> {
  const missingBars = Math.max(0, coverage.expectedBars - coverage.presentBars);
  if (coverage.expectedBars === 0) return { reason: "not-yet", missingBars: 0 };
  if (coverage.presentBars === 0) return { reason: "no-bars", missingBars };
  return { reason: "gaps", missingBars };
}

/** The reason for each withheld candle level, read from the coverage LV-1 already records. */
export function withheldReasons(
  missing: readonly ComputedLevelType[], coverage: LevelCoverage, timeframe: string,
): WithheldLevel[] {
  // The loader reads only the prior session and today (useTradeLevels), so earlier week days arrive empty.
  const earlierDays = coverage.week.slice(0, Math.max(0, coverage.week.length - 2));
  return missing.map((key) => {
    const window = WINDOW[key] ?? "prior session";
    let why: Pick<WithheldLevel, "reason" | "missingBars">;
    if (key === "rth_close" && timeframe !== "1m") why = { reason: "needs-1m", missingBars: 0 };
    else if (key === "week_high" || key === "week_low") {
      const total = coverage.week.reduce((sum, day) => sum + Math.max(0, day.expectedBars - day.presentBars), 0);
      why = earlierDays.some((day) => day.presentBars === 0 && day.expectedBars > 0)
        ? { reason: "not-loaded", missingBars: total }
        : { reason: "gaps", missingBars: total };
    } else if (key === "rth_open" || key === "rth_close") {
      why = coverage.rth.presentBars === 0 ? fromWindow(coverage.rth) : { reason: "gaps", missingBars: 1 };
    } else if (key === "h1_high" || key === "h1_low" || key === "h4_high" || key === "h4_low") {
      const bucket = key.startsWith("h1") ? coverage.h1 : coverage.h4;
      why = bucket ? fromWindow(bucket) : { reason: "not-loaded", missingBars: 0 };
    } else if (key === "globex_open") {
      why = coverage.overnight.presentBars === 0 ? fromWindow(coverage.overnight) : { reason: "gaps", missingBars: 1 };
    } else {
      why = fromWindow(key === "pdh_globex" || key === "pdl_globex" ? coverage.previous : key === "onh" || key === "onl" ? coverage.overnight : coverage.rth);
    }
    return { key, window, ...why };
  });
}

/** The ADR band keys (docs/12 LV-04), in payload order. */
export const ADR_LEVEL_KEYS: readonly ComputedLevelType[] = ["adr_high", "adr_low", "adr_inner_high", "adr_inner_low"];

/**
 * The ADR bands, named as withheld when the 14-session history cannot produce them: no bars at all is
 * `no-bars`, a partial history is `gaps`. The bands are never computed from an incomplete history (OD-35).
 */
export function adrWithheld(coverage: AdrCoverage): WithheldLevel[] {
  if (coverage.complete) return [];
  const reason: WithheldReason = coverage.presentBars === 0 ? "no-bars" : "gaps";
  const missingBars = Math.max(0, coverage.expectedBars - coverage.presentBars);
  return ADR_LEVEL_KEYS.map((key) => ({ key, reason, window: "prior 14 sessions" as const, missingBars }));
}

export const SETTLEMENT_LEVEL_KEYS: readonly ComputedLevelType[] = ["pdc", "pp", "r1", "s1", "r2", "s2"];
export function settlementWithheld(missing: readonly ComputedLevelType[], coverage: LevelCoverage, settlementAvailable: boolean): WithheldLevel[] {
  const why = settlementAvailable ? fromWindow(coverage.previous) : { reason: "no-settlement" as const, missingBars: 0 };
  return missing.map((key) => ({ key, window: "prior session" as const, ...why }));
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function reasonText(reason: WithheldReason, window: WithheldLevel["window"], missingBars: number) {
  if (window === "prior 14 sessions") {
    return reason === "no-bars"
      ? "no bars loaded for the prior 14 sessions"
      : `${plural(missingBars, "bar")} missing across the prior 14 sessions`;
  }
  switch (reason) {
    case "gaps": return `Yahoo skipped ${plural(missingBars, "bar")} (${window})`;
    case "no-bars": return `no bars from Yahoo (${window})`;
    case "not-loaded": return "earlier sessions this week not loaded";
    case "needs-1m": return "needs 1m bars";
    case "not-yet": return "not formed by the entry";
    case "no-settlement": return `no settlement from any source (${window})`;
  }
}

/** `PDH Globex, PDL Globex: Yahoo skipped 18 bars (prior session) · Wk high, Wk low: earlier sessions this week not loaded`. */
export function withheldText(withheld: readonly WithheldLevel[]): string {
  const groups = new Map<string, { names: string[]; text: string }>();
  for (const level of withheld) {
    const text = reasonText(level.reason, level.window, level.missingBars);
    const group = groups.get(text) ?? { names: [], text };
    group.names.push(levelLabel(level.key));
    groups.set(text, group);
  }
  return [...groups.values()].map(({ names, text }) => `${names.join(", ")}: ${text}`).join(" · ");
}

interface LevelsViewState {
  status: "off" | "loading" | "none" | "ready";
  lines: readonly unknown[];
  withheld: readonly WithheldLevel[];
  planned: number;
  summary: string;
}

/** The View menu's short status: `18 shown · 6 withheld`. */
export function levelsStatusText(state: LevelsViewState): string {
  if (state.status === "off") return "Off";
  if (state.status === "loading") return "Loading…";
  if (state.status === "none" && !state.withheld.length) return "Unavailable";
  return `${state.lines.length} shown${state.withheld.length ? ` · ${state.withheld.length} withheld` : ""}`;
}

/** The View item's tooltip: what is drawn, what is withheld and why, and every level with its price. */
export function levelsTitle(state: LevelsViewState): string {
  return [
    "Prior-day, overnight and planned levels as of the entry.",
    state.planned ? `${state.planned} from planning sessions.` : "",
    state.withheld.length ? `Withheld, never guessed: ${withheldText(state.withheld)}.` : "",
    state.summary ? `Levels: ${state.summary}` : "",
  ].filter(Boolean).join(" ");
}
