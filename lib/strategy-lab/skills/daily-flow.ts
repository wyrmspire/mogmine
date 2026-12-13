import { sessionDate } from "../../session.ts";
import { BridgeLevelsetSelectionError } from "../../bridge-artifacts/levelset-loader.ts";
import { summarizeSessionTrades } from "../../daily-flow/session-trades.ts";
import { buildPremarketContextBundle } from "../../daily-flow/premarket-context.ts";
import type { Skill, SkillContext, SkillPreflight, SkillResult } from "../types.ts";
import { eodReviewMeta, premarketContextMeta } from "./server-metas.ts";
export { eodReviewMeta, premarketContextMeta } from "./server-metas.ts";

function requestedContext(ctx: SkillContext) {
  const series = ctx.series;
  if (!series || !Number.isInteger(ctx.i) || ctx.i < 0 || ctx.i >= series.time.length
      || series.barMs !== 60_000 || ctx.spec?.symbol !== series.symbol) return null;
  const open = series.time[ctx.i];
  const close = open + series.barMs;
  if (!Number.isFinite(open) || !Number.isFinite(close)) return null;
  const date = series.sessionDate[ctx.i];
  if (date !== sessionDate(close - 1)) return null;
  return { sessionDate: date, symbol: ctx.spec.symbol, asOf: new Date(close).toISOString() };
}

function preflightContext(ctx: SkillContext): SkillPreflight {
  return requestedContext(ctx) ? { ok: true } : {
    ok: false, reason: "coverage", detail: "A visible closed one-minute bar with matching instrument and session is required; no default historical session is used.",
  };
}

function computePremarketContext(ctx: SkillContext): SkillResult {
  const request = requestedContext(ctx);
  if (!request) return preflightContext(ctx) as Exclude<SkillPreflight, { ok: true }>;
  const findingsStatus =
    typeof ctx.params.findingsStatus === "string" ? ctx.params.findingsStatus : "all";
  const findingsLimit =
    typeof ctx.params.findingsLimit === "number" ? ctx.params.findingsLimit : 5;

  let bundle;
  try {
    bundle = buildPremarketContextBundle({ request, findingsStatus, findingsLimit });
  } catch (error) {
    const code = error instanceof BridgeLevelsetSelectionError ? error.code : "artifact-error";
    return { ok: false, reason: code === "not-known-yet" ? "not-known-yet" : "no-level", detail: `Requested Bridge context [${code}] unavailable for ${request.symbol} ${request.sessionDate} at ${request.asOf}: ${error instanceof Error ? error.message : "artifact loading failed"}` };
  }

  return {
    ok: true,
    values: {
      mode: bundle.mode,
      sessionDate: bundle.sessionDate,
      cutoffAsOf: bundle.cutoffAsOf,
      adrValue: bundle.adrValue,
      anchorGlobexOpen: bundle.anchorGlobexOpen,
      canonicalLevelsCount: bundle.canonicalLevels.length,
      adrZonesCount: bundle.adrZones.length,
      findingsMatched: bundle.findings.totalMatched,
      findingsReturned: bundle.findings.returned,
      summaryText: bundle.summaryLines.join("\n"),
      bundleJson: JSON.stringify(bundle),
    },
    notes: ["Session and as-of derive from the visible closed bar, never the first bundled artifact. Research attached to this historical context is decision-time qualified; current knowledge is a separate retrieval mode."],
  };
}

export const premarketContextSkill: Skill = {
  meta: premarketContextMeta,
  preflight: preflightContext,
  compute: computePremarketContext,
};

function computeEodReview(ctx: SkillContext): SkillResult {
  const request = requestedContext(ctx);
  if (!request) return preflightContext(ctx) as Exclude<SkillPreflight, { ok: true }>;
  const where = `${request.symbol} ${request.sessionDate} at ${request.asOf}`;
  const trades = ctx.sessionTrades;
  if (!trades) {
    return {
      ok: false, reason: "coverage",
      detail: ctx.entryMs !== undefined
        ? `eodReview needs a point-in-time request with at, not trade_id (${where}).`
        : `Authorized session trade context has not been supplied for ${where}; an absent trade list is not a verified empty session.`,
    };
  }
  if (trades.sessionDate !== request.sessionDate || Date.parse(request.asOf) > trades.asOfMs) {
    return { ok: false, reason: "coverage", detail: `The supplied session trades (${trades.sessionDate} as of ${new Date(trades.asOfMs).toISOString()}) do not match the request for ${where}.` };
  }
  const summary = summarizeSessionTrades(trades);
  const notes = ["Real journal trades, read only, as known at the decision time. Results are gross R (before fees); open trades are not in the total."];
  let plannedLevelsCount: number | null = null;
  let adrZonesCount: number | null = null;
  try {
    const findingsStatus = typeof ctx.params.findingsStatus === "string" ? ctx.params.findingsStatus : "all";
    const findingsLimit = typeof ctx.params.findingsLimit === "number" ? ctx.params.findingsLimit : 5;
    const bundle = buildPremarketContextBundle({ request, findingsStatus, findingsLimit });
    plannedLevelsCount = bundle.canonicalLevels.length;
    adrZonesCount = bundle.adrZones.length;
  } catch (error) {
    const code = error instanceof BridgeLevelsetSelectionError ? error.code : "artifact-error";
    notes.push(`Bridge levels are unavailable for ${request.sessionDate} [${code}], so plannedLevelsCount and adrZonesCount are null. The trade summary does not depend on them.`);
  }
  return { ok: true, values: { ...summary, plannedLevelsCount, adrZonesCount }, notes };
}
export const eodReviewSkill: Skill = {
  meta: eodReviewMeta,
  preflight: preflightContext,
  compute: computeEodReview,
};

export const DAILY_FLOW_SKILLS: readonly Skill[] = [
  premarketContextSkill,
  eodReviewSkill,
];
