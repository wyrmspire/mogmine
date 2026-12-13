/** Descriptive Bridge-style candle facts, using existing time-qualified app levels.
 * Definitions: MogBridge 3fb594a lib/level-interactions/index.ts (draft-1).
 * This bounded line adapter has no episode state, directional score or volume baseline.
 */
import { aggregate } from "../aggregate.ts";
import { getCanonicalLevels, loadBridgeLevelsetForRequest } from "../../bridge-artifacts/levelset-loader.ts";
import { sessionDate } from "../../session.ts";
import type { AggregatedBar, LevelKey, Skill, SkillContext, SkillPreflight, SkillResult } from "../types.ts";

const LEVELS = ["pdh", "pdl", "pdc", "onh", "onl", "rth_open", "or_high", "or_low", "or_mid"] as const;
const FIVE = 300_000;
const position = (price: number, level: number) => price > level ? "above" : price < level ? "below" : "at_line";

function resolveLevel(ctx: SkillContext, key: unknown): { value: number; availableAt: number; approx: boolean } | Exclude<SkillPreflight, { ok: true }> {
  const bridgeId = typeof ctx.params.bridgeLevelsetId === "string" && ctx.params.bridgeLevelsetId.length > 0
    ? ctx.params.bridgeLevelsetId
    : null;
  if (bridgeId) {
    if (typeof key !== "string" || key.length === 0) {
      return { ok: false, reason: "bad-params", detail: "Provide a level key from the Bridge levelset-5 artifact." };
    }
    let levels;
    try {
      const series = ctx.series;
      if (!series || !Number.isInteger(ctx.i) || ctx.i < 0 || ctx.i >= series.time.length
          || series.barMs !== 60_000 || ctx.spec.symbol !== series.symbol) {
        return { ok: false, reason: "coverage", detail: "A matching instrument and visible closed minute bar are required for Bridge context." };
      }
      const close = series.time[ctx.i] + series.barMs;
      const date = series.sessionDate[ctx.i];
      if (!Number.isFinite(close) || date !== sessionDate(close - 1)) {
        return { ok: false, reason: "coverage", detail: "Bridge session and visible bar clock disagree; context is withheld." };
      }
      levels = getCanonicalLevels(loadBridgeLevelsetForRequest({
        artifactId: bridgeId, sessionDate: date, symbol: ctx.spec.symbol, asOf: new Date(close).toISOString(),
      }));
    } catch (err) {
      return { ok: false, reason: "no-level", detail: err instanceof Error ? err.message : "Failed to load Bridge levelset." };
    }
    const found = levels.find((l) => l.key === key);
    if (!found) return { ok: false, reason: "no-level", detail: `${key} is not present in Bridge levelset ${bridgeId}.` };
    return { value: found.price, availableAt: found.availableAt, approx: false };
  }
  if (typeof key !== "string" || !LEVELS.includes(key as typeof LEVELS[number])) {
    return { ok: false, reason: "bad-params", detail: "Choose an existing static level; moving VWAP and week extrema are excluded." };
  }
  const level = ctx.levels.byKey.get(key as LevelKey);
  if (!level) return { ok: false, reason: "no-level", detail: `${key} is unavailable; no level is inferred.` };
  return { value: level.value, availableAt: level.availableAt, approx: level.approx ?? false };
}

function prepare(ctx: SkillContext): { bars: AggregatedBar[]; value: number; availableAt: number; approx: boolean } | Exclude<SkillPreflight, { ok: true }> {
  const level = resolveLevel(ctx, ctx.params.level);
  if ("ok" in level) return level;
  if (!(ctx.spec.tickSize > 0) || !Number.isFinite(level.value)
      || Math.abs(level.value / ctx.spec.tickSize - Math.round(level.value / ctx.spec.tickSize)) > 1e-6) {
    return { ok: false, reason: "no-level", detail: "Level is not a finite executable tick price; it is not repaired." };
  }
  if (ctx.i < 0 || ctx.i >= ctx.series.time.length) return { ok: false, reason: "coverage", detail: "No decision bar." };
  const end = Math.floor((ctx.series.time[ctx.i] + 60_000) / FIVE) * FIVE;
  const start = end - 3 * FIVE;
  if (!Number.isFinite(level.availableAt) || level.availableAt > start) {
    return { ok: false, reason: "not-known-yet", detail: "Level must be available before all three observed bars begin." };
  }
  const bars: AggregatedBar[] = [];
  for (let t = start; t < end; t += FIVE) {
    const i = ctx.series.byTime.get(t + FIVE - 60_000);
    const bar = i === undefined || i > ctx.i ? null : aggregate(ctx.series, i, 5);
    if (!bar || bar.startTime !== t || bar.forming || bar.present !== 5 || bar.expected !== 5
        || ctx.series.sessionDate[i!] !== ctx.series.sessionDate[ctx.i]) {
      return { ok: false, reason: "coverage", detail: "Three contiguous complete five-minute bars in the same session are required; gaps are not bridged." };
    }
    // Validate each constituent: aggregation can hide an off-grid interior close.
    for (let minute = t; minute < t + FIVE; minute += 60_000) {
      const row = ctx.series.byTime.get(minute)!;
      for (const price of [ctx.series.open[row], ctx.series.high[row], ctx.series.low[row], ctx.series.close[row]]) {
        if (!Number.isFinite(price) || Math.abs(price / ctx.spec.tickSize - Math.round(price / ctx.spec.tickSize)) > 1e-6) {
          return { ok: false, reason: "coverage", detail: "Observed prices are off-grid; prices are not snapped." };
        }
      }
    }
    bars.push(bar);
  }
  return { bars, value: level.value, availableAt: level.availableAt, approx: level.approx ?? false };
}

function compute(ctx: SkillContext): SkillResult {
  const ready = prepare(ctx);
  if ("ok" in ready) return ready;
  const { bars, value, availableAt, approx } = ready;
  const [first, prior, last] = bars;
  const touch = (bar: AggregatedBar) => bar.low <= value && bar.high >= value;
  const x = Math.min(last.open, last.close), y = Math.max(last.open, last.close);
  const px = Math.min(prior.open, prior.close), py = Math.max(prior.open, prior.close);
  const opposite = (last.close > last.open && prior.close < prior.open) || (last.close < last.open && prior.close > prior.open);
  const relation = last.high === prior.high && last.low === prior.low ? "equal_range"
    : last.high <= prior.high && last.low >= prior.low ? "inside"
    : last.high >= prior.high && last.low <= prior.low ? "outside" : "neither";
  const ticks = (distance: number) => Math.round(distance / ctx.spec.tickSize);
  const path = Math.abs(prior.close - first.close) + Math.abs(last.close - prior.close);
  return {
    ok: true,
    values: {
      levelPrice: value, levelAvailableAt: availableAt, levelApproximate: approx,
      observedFrom: first.startTime, knownAt: last.endTime,
      firstTouch: touch(first), secondTouch: touch(prior), latestTouch: touch(last),
      firstClose: position(first.close, value), secondClose: position(prior.close, value), latestClose: position(last.close, value),
      candleRelation: relation,
      engulfingBody: opposite && py > px && y > x && x <= px && y >= py && (x < px || y > py),
      closeMoveTicks: ticks(last.close - prior.close), netCloseTicks: ticks(last.close - first.close), pathTicks: ticks(path),
      latestVolume: Number.isFinite(last.volume) ? last.volume : null,
      missingVolumeBars: bars.filter((bar) => !Number.isFinite(bar.volume)).length,
    },
    notes: ["Three completed 5m bars at an existing app line level; simultaneous OHLC facts reveal no intrabar order or trader intent.",
      "Raw volume only: no same-clock baseline, relative-volume claim, alert, directional edge or trade recommendation. App level definitions are not certified canonical Bridge producer parity."],
  };
}

export const levelInteraction: Skill = {
  meta: {
    id: "levelInteraction", version: "1.0.0", kind: "feature", title: "Three-bar level interaction",
    description: "Closed 5m price interaction at an existing static level: three touches/close positions, inside/outside/equal range, opposite-body engulfing, signed close travel and raw volume. Descriptive Bridge-style facts, not a signal.",
    status: "active", knownAt: "bar-close",
    needs: { baseTimeframe: "1m", lookbackMinutes: 20, priorSessions: 4, volume: false },
    params: [{ key: "level", type: "enum", default: "pdh", options: LEVELS, label: "Existing static level" }],
    outputs: [
      { key: "levelPrice", type: "number", label: "Existing level price" },
      { key: "levelAvailableAt", type: "number", label: "Level known at (UTC ms)" },
      { key: "levelApproximate", type: "boolean", label: "Level inputs approximate" },
      { key: "observedFrom", type: "number", label: "Observation starts (UTC ms)" },
      { key: "knownAt", type: "number", label: "Observation known at (UTC ms)" },
      ...["first", "second", "latest"].flatMap((prefix) => [
        { key: `${prefix}Touch`, type: "boolean" as const, label: `${prefix} bar range touches line` },
        { key: `${prefix}Close`, type: "category" as const, label: `${prefix} close position`, categories: ["above", "at_line", "below"] },
      ]),
      { key: "candleRelation", type: "category", label: "Latest range versus prior", categories: ["equal_range", "inside", "outside", "neither"] },
      { key: "engulfingBody", type: "boolean", label: "Opposite body strictly engulfs prior body" },
      ...["closeMoveTicks", "netCloseTicks", "pathTicks"].map((key) => ({ key, type: "number" as const, label: key, unit: "ticks" as const })),
      { key: "latestVolume", type: "number", label: "Latest 5m raw volume (null if missing)" },
      { key: "missingVolumeBars", type: "number", label: "5m bars with missing volume", unit: "bars" },
    ],
  },
  preflight(ctx) { const ready = prepare(ctx); return "ok" in ready ? ready : { ok: true }; },
  compute,
};
