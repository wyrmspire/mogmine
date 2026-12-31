// Deterministic recipe runner (docs/design-2026-11-24/09 §8.1, SL-8). Plain synchronous call; a Web Worker can wrap
// it later without changing the result. Same recipe + same series + same R size gives the same RunResult (the `ms`
// field aside, which is wall-clock and is taken from an injectable clock).
//
// Scan: each bar in a used session that falls in the recipe window is a candidate. Dedupe gates run first (cheap),
// then the trigger is evaluated with known-at levels only. A passing trigger becomes a trade: entry at the trigger
// close, stop and target from the recipe, qty from fixed R, outcome from bracketOutcome (bars after the entry only).

import type { TradeRecord } from "../trades.ts";
import { attribute, featureKey } from "./attribution.ts";
import {
  collectSeriesSources, readSeriesSourceProvenance, summarizeSessionSources, type SourcedBar,
} from "./bars-cache.ts";
import { evaluateCondition } from "./conditions.ts";
import { createLevelIndex, levelBookAt, withLevels } from "./levels.ts";
import { overlayRecipe } from "./overlay.ts";
import type { LevelBook } from "./types.ts";
import { vwapLevelsAt } from "./vwap.ts";
import { parseEtMinute, validateRecipe, majorOfVersion, inEtWindow, outputSpecOf } from "./recipe.ts";
import { getSkill, SKILLS } from "./registry.ts";
import type { SkillRegistry } from "./registry.ts";
import { decisionMinute } from "./skills/clock.ts";
import { forwardReturn, levelReach, measureBracket, type Bracket } from "./skills/measure.ts";
import type {
  BarSeries, Condition, Match, Recipe, RunResult, SkillContext, SkillOutputRef, SkipReason, Value,
} from "./types.ts";

export const MES_SPEC = { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 } as const;
const BAR_MS = 60_000;
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Mon…Sun for a session date (YYYY-MM-DD). The session date is already the ET trading date. */
function weekdayOf(sessionDate: string): string {
  return WEEKDAY_NAMES[new Date(`${sessionDate}T12:00:00Z`).getUTCDay()];
}

export interface RunContext {
  /** Fixed account R size in dollars. Never inferred from a stop width. */
  rSizeUsd: number;
  /** Where the R size came from, shown on the results header. */
  rSizeSource?: "account" | "default";
  accountName?: string | null;
  /** Closed MES trades to evaluate against the recipe at their entry bars (§8.1, §8.6). */
  trades?: readonly TradeRecord[];
  includeSamples?: boolean;
  registry?: SkillRegistry;
  /** Wall clock for `ms`. Injected by tests; defaults to performance.now(). */
  now?: () => number;
  research?: ResearchRunPlan;
  /** Optional source bars matching `series` when callers pass a `BarSeries` built outside `loadBarSeries`. */
  bars?: readonly SourcedBar[];
}

/** The caller selects a research boundary; the runner derives all claims about the executed run. */
export interface ResearchRunPlan {
  mode?: "discovery" | "validation";
  /** Required for validation and must match the recipe executed by this runner. */
  frozenRecipeHash?: string;
  /** Validation requires both non-empty sets and rejects any overlap. */
  discoverySessions?: readonly string[];
  validationSessions?: readonly string[];
  /** Completed executions before this one. The runner always adds the current trial. */
  priorTrialCount?: number;
  /** The search this run belongs to and the rules already tried in it. The runner adds the current rules itself. */
  search?: { familyId: string; priorRules: readonly string[]; complete: boolean };
  source?: string | null;
  roll?: string | null;
}

export function recipeFingerprint(recipe: Recipe, registry: SkillRegistry = SKILLS): string {
  const checked = validateRecipe(recipe, registry);
  return hashText(JSON.stringify(checked.ok ? checked.recipe : recipe));
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (const char of value) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Key order is not a rule: the server's JSON columns reorder keys. */
function sortedKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Hash of the trading rules only. Names, notes, ids, versions, playbook and account do not make a new idea. */
export function recipeRulesHash(recipe: Recipe, registry: SkillRegistry = SKILLS): string {
  const checked = validateRecipe(recipe, registry);
  const r = checked.ok ? checked.recipe : recipe;
  return hashText(JSON.stringify([
    r.symbol, r.side, r.window, r.trigger, r.entry, r.stop, r.target, r.maxHoldMinutes, r.flatAtEt ?? null, r.sizing,
    r.slippageTicks, r.dedupe, r.sliceBy, r.measure,
  ], sortedKeys));
}

function conditionSearches(condition: Condition, path = "trigger"): string[] {
  if ("all" in condition) return condition.all.flatMap((child, index) => conditionSearches(child, `${path}.all[${index}]`));
  if ("any" in condition) return condition.any.flatMap((child, index) => conditionSearches(child, `${path}.any[${index}]`));
  if ("not" in condition) return conditionSearches(condition.not, `${path}.not`);
  return [`${path}:${condition.skill}.${condition.out}${condition.op}`];
}

function searchStamp(search: NonNullable<ResearchRunPlan["search"]>, rulesHash: string) {
  return {
    familyId: search.familyId, rulesHash,
    ideasTried: new Set([...search.priorRules, rulesHash]).size,
    countComplete: search.complete,
  };
}

function sessionSet(values: readonly string[] | undefined): Set<string> {
  return new Set((values ?? []).filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)));
}

type ReadResult =
  | { ok: true; values: Record<string, Value> }
  | { ok: false; reason: SkipReason; detail: string };

/** Run one skill at the context's bar with the given params and return all its values, or why it skipped. */
export function readSkill(skillId: string, params: Record<string, Value>, ctx: SkillContext, registry: SkillRegistry = SKILLS): ReadResult {
  const skill = getSkill(skillId, registry);
  if (!skill) return { ok: false, reason: "bad-params", detail: `Unknown skill ${skillId}` };
  const scoped = { ...ctx, params };
  try {
    const preflight = skill.preflight(scoped);
    if (!preflight.ok) return preflight;
    const result = skill.compute(scoped);
    return result.ok ? { ok: true, values: result.values } : result;
  } catch (error) {
    return { ok: false, reason: "bad-params", detail: error instanceof Error ? error.message : "Skill failed" };
  }
}

/** One output of a skill reference at the context's bar. Null when the skill skipped. */
export function readOutput(ref: SkillOutputRef, ctx: SkillContext, registry: SkillRegistry = SKILLS): Value {
  const read = readSkill(ref.skill, ref.params ?? {}, ctx, registry);
  return read.ok && Object.hasOwn(read.values, ref.out) ? read.values[ref.out] : null;
}

function majorFor(skillId: string, registry: SkillRegistry): number {
  const skill = getSkill(skillId, registry);
  return skill ? majorOfVersion(skill.meta.version) : 1;
}

function bump(skips: RunResult["skips"], path: string, reason: SkipReason): void {
  const counts = skips[path] ?? {};
  counts[reason] = (counts[reason] ?? 0) + 1;
  skips[path] = counts;
}

function mergeSkips(into: RunResult["skips"], from: RunResult["skips"]): void {
  for (const [path, reasons] of Object.entries(from)) {
    for (const [reason, count] of Object.entries(reasons)) {
      if (count) for (let n = 0; n < count; n += 1) bump(into, path, reason as SkipReason);
    }
  }
}

type Built =
  | { ok: true; bracket: Bracket; entry: number; stop: number; target: number; qty: number; oversized: boolean; stopPoints: number }
  | { ok: false; path: string; reason: SkipReason };

/** Entry, stop, target and quantity for one trigger bar. Prices are integer ticks until the last step. */
function buildTrade(recipe: Recipe, series: BarSeries, i: number, levels: LevelBook, flatMinuteEt: number, rSizeUsd: number): Built {
  const tick = MES_SPEC.tickSize;
  const sign = recipe.side === "long" ? 1 : -1;
  const entryTicks = Math.round(series.close[i] / tick);
  let stopTicks: number;
  let stopCap: number | null = null;
  if (recipe.stop.type === "points") {
    stopTicks = entryTicks - sign * Math.round(recipe.stop.points / tick);
  } else {
    const first = Math.max(series.sessionStart[i], i - recipe.stop.lookbackBars + 1);
    let extreme = sign > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    for (let j = first; j <= i; j += 1) {
      const ticks = sign > 0 ? Math.round(series.low[j] / tick) : Math.round(series.high[j] / tick);
      extreme = sign > 0 ? Math.min(extreme, ticks) : Math.max(extreme, ticks);
    }
    stopTicks = extreme - sign * recipe.stop.ticks;
    stopCap = recipe.stop.maxPoints;
  }
  const stopDistance = sign * (entryTicks - stopTicks);
  if (stopDistance <= 0) return { ok: false, path: "stop", reason: "bad-params" };
  const stopPoints = stopDistance * tick;
  if (stopCap !== null && stopPoints > stopCap) return { ok: false, path: "stop", reason: "bad-params" };

  let targetTicks: number;
  if (recipe.target.type === "points") {
    targetTicks = entryTicks + sign * Math.round(recipe.target.points / tick);
  } else if (recipe.target.type === "rr") {
    targetTicks = entryTicks + sign * Math.round(recipe.target.multiple * stopDistance);
  } else {
    const level = levels.byKey.get(recipe.target.level);
    const levelTicks = level ? Math.round(level.value / tick) : null;
    targetTicks = levelTicks !== null && sign * (levelTicks - entryTicks) > 0
      ? levelTicks
      : entryTicks + sign * Math.round(recipe.target.fallbackPoints / tick);
  }
  if (sign * (targetTicks - entryTicks) <= 0) return { ok: false, path: "target", reason: "bad-params" };

  let qty: number;
  let oversized = false;
  if (recipe.sizing.mode === "risk-r") {
    const fitted = Math.floor((recipe.sizing.riskR * rSizeUsd) / (stopPoints * MES_SPEC.pointValueUsd) + 1e-9);
    oversized = fitted < 1;
    qty = Math.max(1, fitted);
  } else {
    qty = recipe.sizing.qty;
  }

  const stop = stopTicks * tick;
  const target = targetTicks * tick;
  return {
    ok: true,
    entry: entryTicks * tick,
    stop,
    target,
    qty,
    oversized,
    stopPoints,
    bracket: {
      side: recipe.side,
      stop,
      target,
      qty,
      stopSlippageTicks: recipe.slippageTicks.stop,
      marketSlippageTicks: recipe.slippageTicks.market,
      maxHoldMinutes: recipe.maxHoldMinutes,
      flatMinuteEt,
    },
  };
}

/** Run a recipe over the series. Throws when the recipe is invalid; callers validate drafts first. */
export function runRecipe(input: Recipe, series: BarSeries, context: RunContext): RunResult {
  const clock = context.now ?? (() => performance.now());
  const started = clock();
  const registry = context.registry ?? SKILLS;
  const checked = validateRecipe(input, registry);
  if (!checked.ok) {
    throw new Error(`Invalid recipe: ${checked.errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
  }
  const recipe = checked.recipe;
  const recipeHash = recipeFingerprint(recipe);
  const rSize = context.rSizeUsd;
  if (!(Number.isFinite(rSize) && rSize > 0)) throw new Error("R size must be a positive dollar amount");

  const researchMode = context.research?.mode ?? "discovery";
  const discoverySessions = sessionSet(context.research?.discoverySessions);
  const validationSessions = sessionSet(context.research?.validationSessions);
  if (researchMode === "validation") {
    if (context.research?.frozenRecipeHash !== recipeHash) throw new Error("Validation requires the frozen recipe hash for this recipe");
    if (!discoverySessions.size || !validationSessions.size) throw new Error("Validation requires explicit discovery and validation session sets");
    for (const date of validationSessions) {
      if (discoverySessions.has(date)) throw new Error(`Validation session ${date} overlaps the discovery set`);
    }
  }

  const index = createLevelIndex(series);
  const flatMinuteEt = parseEtMinute(recipe.flatAtEt) ?? 1019; // validated above; 1019 = 16:59
  const researchBoundary = researchMode === "validation" ? validationSessions : discoverySessions;
  const usable = new Set(series.sessions
    .filter((s) => !s.excluded && s.baseTimeframe === "1m" && (!researchBoundary.size || researchBoundary.has(s.date)))
    .map((s) => s.date));
  if (researchMode === "validation" && !usable.size) throw new Error("None of the held-out validation sessions are available in this data set");
  const skips: RunResult["skips"] = {};
  const matches: Match[] = [];
  const perSession = new Map<string, number>();
  let candidates = 0;
  let lastDecision: number | null = null;
  let openUntil: number | null = null;

  for (let i = 0; i < series.time.length; i += 1) {
    const date = series.sessionDate[i];
    if (!usable.has(date)) continue;
    if (!inEtWindow(decisionMinute(series, i), recipe.window.startEt, recipe.window.endEt)) continue;
    if (recipe.window.days && !(recipe.window.days as string[]).includes(weekdayOf(date))) continue;
    candidates += 1;

    const decision = series.time[i] + BAR_MS;
    if (recipe.dedupe.oneAtATime && openUntil !== null && decision < openUntil) continue;
    if (lastDecision !== null && decision - lastDecision < recipe.dedupe.cooldownMinutes * BAR_MS) continue;
    if ((perSession.get(date) ?? 0) >= recipe.dedupe.maxPerSession) continue;

    const ctx: SkillContext = {
      series, i, params: {}, spec: { ...MES_SPEC }, rSizeUsd: rSize,
      levels: withLevels(levelBookAt(index, i), vwapLevelsAt(series, i)),
    };
    const verdict = evaluateCondition(recipe.trigger, ctx, registry);
    mergeSkips(skips, verdict.skips);
    if (!verdict.passed) continue;

    const built = buildTrade(recipe, series, i, ctx.levels, flatMinuteEt, rSize);
    if (!built.ok) {
      bump(skips, built.path, built.reason);
      continue;
    }
    const outcome = measureBracket(series, i, built.bracket, MES_SPEC, rSize);
    if (!outcome.ok) {
      bump(skips, "outcome", outcome.reason);
      continue;
    }

    const features: Record<string, Value> = {};
    for (const ref of recipe.sliceBy) {
      features[featureKey(ref, majorFor(ref.skill, registry))] = readOutput(ref, ctx, registry);
    }
    for (const level of recipe.measure.levelReach ?? []) {
      const read = readSkill(levelReach.meta.id, {
        side: recipe.side, stop: built.stop, level, maxHoldMinutes: recipe.maxHoldMinutes, flatMinuteEt,
      }, ctx, registry);
      if (read.ok) {
        for (const [out, value] of Object.entries(read.values)) {
          features[featureKey({ skill: levelReach.meta.id, params: { level }, out }, 1)] = value;
        }
      }
    }
    for (const minutes of recipe.measure.forwardMinutes ?? []) {
      const read = readSkill(forwardReturn.meta.id, { side: recipe.side, forwardMinutes: minutes }, ctx, registry);
      if (read.ok) {
        for (const [out, value] of Object.entries(read.values)) {
          features[featureKey({ skill: forwardReturn.meta.id, params: { forwardMinutes: minutes }, out }, 1)] = value;
        }
      }
    }

    matches.push({
      i,
      time: series.time[i],
      sessionDate: date,
      entry: built.entry,
      stop: built.stop,
      target: built.target,
      qty: built.qty,
      oversized: built.oversized,
      features,
      outcome: outcome.outcome,
    });
    perSession.set(date, (perSession.get(date) ?? 0) + 1);
    lastDecision = decision;
    openUntil = outcome.outcome.exitTime;
  }

  const attr = attribute(matches, recipe.sliceBy, {
    outputSpec: (ref) => outputSpecOf(ref, registry),
    featureKeyOf: (ref) => featureKey(ref, majorFor(ref.skill, registry)),
    tickSize: MES_SPEC.tickSize,
    pointValueUsd: MES_SPEC.pointValueUsd,
  });

  const usedSessions = series.sessions.filter((s) => usable.has(s.date));
  const excluded = series.sessions
    .filter((s) => !usable.has(s.date))
    .map((s) => ({ date: s.date, reason: s.excluded?.reason ?? `only ${s.baseTimeframe} bars` }));

  const overlays = context.trades
    ? overlayRecipe({
      recipe,
      series,
      trades: context.trades,
      rSize: { usd: rSize, source: context.rSizeSource ?? "default" },
      accountName: context.accountName,
      run: { matches },
      includeSamples: context.includeSamples,
      registry,
    }).rows
    : [];

  const ambiguousStopCount = matches.filter((m) => m.outcome.exitReason === "ambiguous-stop").length;
  const usedSessionDates = usedSessions.map((s) => s.date);
  const barProvenance = context.bars
    ? summarizeSessionSources(collectSeriesSources(series, context.bars), usedSessionDates)
    : readSeriesSourceProvenance(series, usedSessionDates);
  const resolvedSource = context.research?.source !== undefined
    ? context.research.source
    : (barProvenance ?? series.symbol);

  return {
    recipe: { id: recipe.id, version: recipe.version },
    data: {
      sessionsRequested: series.sessions.length,
      sessionsUsed: usedSessionDates,
      excluded,
      barsMissing: usedSessions.reduce((sum, s) => sum + Math.max(0, s.expectedBars - s.presentBars), 0),
      volumeMissing: usedSessions.reduce((sum, s) => sum + s.volumeMissing, 0),
      rSize: { usd: rSize, source: context.rSizeSource ?? "default" },
      sameBarPolicy: "conservative-stop",
      ambiguousStopCount,
      research: {
        mode: researchMode,
        conditionsSearched: conditionSearches(recipe.trigger),
        variantsSearched: [recipeHash],
        independentSessionCount: usedSessions.length,
        recipeHash,
        source: resolvedSource,
        roll: context.research?.roll ?? null,
        heldOut: researchMode === "validation",
        trialCount: Math.max(0, Math.trunc(context.research?.priorTrialCount ?? 0)) + 1,
        ...(context.research?.search ? searchStamp(context.research.search, recipeRulesHash(recipe, registry)) : {}),
        discoverySessions: [...discoverySessions].sort(),
        validationSessions: [...validationSessions].sort(),
      },
    },
    candidates,
    skips,
    matches,
    overlays,
    stats: attr.stats,
    splits: attr.splits,
    separators: attr.separators,
    timeOfDay: attr.timeOfDay,
    ms: clock() - started,
  };
}
