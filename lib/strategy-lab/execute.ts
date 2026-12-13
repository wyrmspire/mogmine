// MM-W12 K: run approved registry skills (docs/32 §6 level 2) at a point in time, with no lookahead. Pure: no I/O.
// Reuses the registry's own preflight/compute; nothing here is a new engine.
//
// Visibility rule: a 1m bar is visible only once its span has ended (time + 60 s <= cutoff). Feature and label skills
// (knownAt "bar-close") see bars closed by `at`, and the decision bar is the last of them. Measure skills (knownAt
// "after-entry") exist only for a closed trade: they enter at the last bar closed by the trade's entry time and may read
// bars closed by its exit time, never later. A bar after the cutoff is dropped before the series is built, so passing
// future bars cannot change a result.

import { canonicalLabLevelKey, createLevelIndex, levelBookAt, withLevels } from "./levels.ts";
import { getSkill } from "./registry.ts";
import { SERVER_SKILLS } from "./registry-server.ts";
import type { SkillRegistry } from "./registry.ts";
import { buildBarSeries } from "./series.ts";
import { recentCoverage } from "./coverage.ts";
import { vwapLevelsAt } from "./vwap.ts";
import type { SessionTradeContext } from "../daily-flow/session-trades.ts";
import type { BarSeries, LabStopMove, ParamSpec, SkillContext, SourceBar, Value } from "./types.ts";

const BAR_MS = 60_000;
/** The decision bar must close within this long before `at`, or the answer would describe stale data. */
export const MAX_STALE_MS = 5 * BAR_MS;
const SPEC = { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 } as const;

export interface TradeEvidence {
  /** UTC ms. The entry fills at the close of the last bar closed by this time. */
  entryMs: number;
  /** UTC ms. A measure may read bars closed by this time and no later. */
  exitMs: number;
  side: "long" | "short";
  /** Initial (else working) stop price, used when a measure declares `stop` and the caller gave none. */
  stop: number | null;
  /** Planned target price, used when a measure declares `target` and the caller gave none. */
  target: number | null;
  /** Recorded stop moves (time-sorted), for measures that read the stop path. */
  stopMoves?: readonly LabStopMove[];
  /** The trade's recorded entry price, for measures that reconstruct the recorded trade. */
  entryPrice?: number | null;
}

export interface ExecuteInput {
  registry?: SkillRegistry;
  /** "id@major" references. */
  skillRefs: readonly string[];
  /** Per skill ref, the skill's declared parameters. Anything undeclared is refused. */
  params?: Record<string, Record<string, unknown>>;
  /** 1m source bars, open-time ms. Bars that have not closed by the cutoff are ignored. */
  bars: readonly SourceBar[];
  /** ISO time: the decision time. */
  at: string;
  symbol?: string;
  timeframe?: string;
  /** Present only when evaluating a closed trade. */
  trade?: TradeEvidence;
  /** Fixed account R size; required for measures that report R. */
  rSizeUsd?: number;
  /** Real session trades for eodReview; passed through untouched. */
  sessionTrades?: SessionTradeContext;
}

export interface ExecuteInputs {
  symbol: string;
  timeframe: "1m";
  bars_used: number;
  /** ISO close time of the last bar the skill could see. */
  data_cutoff: string | null;
  /** Local coverage at this skill's cutoff, separate from whole-session eligibility. */
  recent_coverage: ReturnType<typeof recentCoverage>;
}

export interface SkillRun {
  skill: string;
  version: string;
  kind: "feature" | "label" | "measure";
  known_at: "bar-close" | "after-entry";
  status: "ok" | "unavailable";
  values?: Record<string, Value>;
  notes?: string[];
  unavailable?: { reason: string; detail: string };
  params: Record<string, Value>;
  inputs: ExecuteInputs;
  /** Set on measures: they describe what happened after entry, so they are hindsight about a closed trade. */
  hindsight?: string;
}

export type ExecuteOutcome =
  | { ok: true; at: string; results: SkillRun[] }
  | { ok: false; errors: { skill: string; message: string }[] };

function checkValue(spec: ParamSpec, value: unknown): string | null {
  if (spec.type === "boolean") return typeof value === "boolean" ? null : `${spec.key} must be true or false`;
  if (spec.type === "enum") {
    return typeof value === "string" && (spec.options ?? []).includes(value)
      ? null : `${spec.key} must be one of ${(spec.options ?? []).join(", ")}`;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return `${spec.key} must be a number`;
  if (spec.type === "integer" && !Number.isInteger(value)) return `${spec.key} must be a whole number`;
  if (spec.min !== undefined && value < spec.min) return `${spec.key} must be at least ${spec.min}`;
  if (spec.max !== undefined && value > spec.max) return `${spec.key} must be at most ${spec.max}`;
  return null;
}

function countClosed(bars: readonly SourceBar[], cutoff: number): SourceBar[] {
  return bars.filter((bar) => Number.isFinite(bar.time) && bar.time + BAR_MS <= cutoff);
}

/** Index of the last bar closed by `cutoff`, or -1. */
function lastClosed(series: BarSeries, cutoff: number): number {
  let lo = 0;
  let hi = series.time.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series.time[mid] + BAR_MS <= cutoff) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

export function executeSkills(input: ExecuteInput): ExecuteOutcome {
  const registry = input.registry ?? SERVER_SKILLS;
  const errors: { skill: string; message: string }[] = [];
  const atMs = Date.parse(input.at);
  if (!Number.isFinite(atMs)) return { ok: false, errors: [{ skill: "*", message: "at must be an ISO-8601 time." }] };
  const symbol = input.symbol ?? "MES";
  const timeframe = input.timeframe ?? "1m";
  if (symbol !== SPEC.symbol) errors.push({ skill: "*", message: "symbol must be MES (the Strategy Lab's MVP symbol)." });
  if (timeframe !== "1m") errors.push({ skill: "*", message: "timeframe must be 1m: skills are computed from 1m bars." });
  if (input.skillRefs.length === 0) errors.push({ skill: "*", message: "skills must name at least one skill (id@major)." });
  for (const key of Object.keys(input.params ?? {})) {
    if (!input.skillRefs.includes(key)) errors.push({ skill: key, message: `params given for ${key}, which is not in skills.` });
  }

  const planned = [];
  for (const ref of input.skillRefs) {
    const skill = ref.includes("@") ? getSkill(ref, registry) : undefined;
    if (!skill) {
      errors.push({ skill: ref, message: `Unknown skill "${ref}". Use id@major as listed by GET /strategy-lab/skills.` });
      continue;
    }
    const meta = skill.meta;
    const given = input.params?.[ref] ?? {};
    const effective: Record<string, Value> = {};
    for (const [key, value] of Object.entries(given)) {
      const spec = meta.params.find((p) => p.key === key);
      if (!spec) {
        errors.push({ skill: ref, message: meta.params.length === 0
          ? `${ref} declares no parameters; "${key}" is not accepted.`
          : `Unknown parameter "${key}" for ${ref}. Declared: ${meta.params.map((p) => p.key).join(", ")}.` });
        continue;
      }
      // Legacy level keys (`pdh`) meant the Globex scope; normalize before the enum check.
      const canonical = key === "level" ? canonicalLabLevelKey(value) : null;
      const normalized = canonical && (spec.options ?? []).includes(canonical) ? canonical : value;
      const problem = checkValue(spec, normalized);
      if (problem) errors.push({ skill: ref, message: `${ref}: ${problem}.` });
      else effective[key] = normalized as Value;
    }
    if (meta.knownAt === "after-entry" && !input.trade) {
      errors.push({ skill: ref, message: `${ref} is an after-entry measure: it needs a closed trade (send trade_id). It cannot be run at a point in time.` });
      continue;
    }
    if (input.trade) {
      // The trade is the subject of the run: any skill that declares side, stop or target defaults
      // them from the trade when the caller gave none — features as well as measures. Without this a
      // side-declaring feature (structureStop, confirm1m) silently falls back to its own long default
      // on a short trade and returns a stop on the wrong side of the entry.
      const { side, stop, target } = input.trade;
      const fill: Record<string, Value | null> = { side, stop, target };
      for (const spec of meta.params) {
        if (!(spec.key in effective) && fill[spec.key] != null) effective[spec.key] = fill[spec.key] as Value;
      }
    }
    planned.push({ ref, skill, effective });
  }
  if (errors.length > 0) return { ok: false, errors };

  const trade = input.trade;
  const feature = buildBarSeries(SPEC.symbol, countClosed(input.bars, trade ? trade.entryMs : atMs));
  const measure = trade ? buildBarSeries(SPEC.symbol, countClosed(input.bars, trade.exitMs)) : null;
  const decisionMs = trade ? trade.entryMs : atMs;
  const results: SkillRun[] = planned.map(({ ref, skill, effective }) => {
    const { meta } = skill;
    const isMeasure = meta.knownAt === "after-entry";
    const series = isMeasure && measure ? measure : feature;
    const cutoffMs = isMeasure && trade ? trade.exitMs : decisionMs;
    const i = lastClosed(series, decisionMs);
    const visible = lastClosed(series, cutoffMs) + 1;
    const lastTime = visible > 0 ? series.time[visible - 1] + BAR_MS : null;
    const inputs: ExecuteInputs = {
      symbol, timeframe: "1m", bars_used: visible, data_cutoff: lastTime === null ? null : new Date(lastTime).toISOString(),
      recent_coverage: recentCoverage(series, cutoffMs),
    };
    const base = {
      skill: ref, version: meta.version, kind: meta.kind, known_at: meta.knownAt, params: effective, inputs,
      ...(isMeasure ? { hindsight: "After-entry measure on a closed trade: it uses bars between entry and exit, so it is hindsight, not a signal known at entry." } : {}),
    };
    const skip = (reason: string, detail: string): SkillRun => ({ ...base, status: "unavailable", unavailable: { reason, detail } });
    if (i < 0) return skip("coverage", "No bar had closed by the decision time in the data supplied.");
    if (decisionMs - (series.time[i] + BAR_MS) > MAX_STALE_MS) {
      return skip("coverage", "The last closed bar is more than 5 minutes before the decision time (a gap, halt or missing data).");
    }
    const index = createLevelIndex(series);
    const ctx: SkillContext = {
      series, i, params: effective, spec: { ...SPEC },
      rSizeUsd: input.rSizeUsd ?? 0,
      ...(input.sessionTrades ? { sessionTrades: input.sessionTrades } : {}),
      levels: withLevels(levelBookAt(index, i), vwapLevelsAt(series, i)),
      ...(trade ? {
        stopMoves: trade.stopMoves ?? [],
        entryMs: trade.entryMs,
        exitMs: trade.exitMs,
        ...(trade.entryPrice != null ? { entryPrice: trade.entryPrice } : {}),
      } : {}),
    };
    try {
      const pre = skill.preflight(ctx);
      if (!pre.ok) return skip(pre.reason, pre.detail);
      const out = skill.compute(ctx);
      if (!out.ok) return skip(out.reason, out.detail);
      return { ...base, status: "ok", values: out.values, ...(out.notes?.length ? { notes: out.notes } : {}) };
    } catch (error) {
      return skip("bad-params", error instanceof Error ? error.message : "Skill failed");
    }
  });
  return { ok: true, at: new Date(atMs).toISOString(), results };
}
