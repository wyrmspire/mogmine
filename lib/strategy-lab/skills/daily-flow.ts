import { sessionDate } from "../../session.ts";
import { BridgeLevelsetSelectionError } from "../../bridge-artifacts/levelset-loader.ts";
import { buildPremarketContextBundle } from "../../daily-flow/premarket-context.ts";
import type {
  OutputSpec,
  ParamSpec,
  Skill,
  SkillContext,
  SkillMeta,
  SkillPreflight,
  SkillResult,
} from "../types.ts";

const findingsParams: readonly ParamSpec[] = [
  {
    key: "findingsStatus",
    type: "enum",
    default: "all",
    options: ["all", "CLOSED", "completed", "OPEN", "ACTIVE", "REJECTED"],
    label: "Filter research findings by status",
  },
  {
    key: "findingsLimit",
    type: "integer",
    default: 5,
    min: 1,
    max: 20,
    label: "Maximum number of research findings to include",
  },
];

const premarketOutputs: readonly OutputSpec[] = [
  { key: "adrValue", type: "number", label: "ADR value" },
  { key: "anchorGlobexOpen", type: "number", label: "Globex open anchor" },
  { key: "canonicalLevelsCount", type: "number", label: "Canonical levels count" },
  { key: "adrZonesCount", type: "number", label: "ADR proximity zones count" },
  { key: "findingsMatched", type: "number", label: "Total matching findings" },
  { key: "findingsReturned", type: "number", label: "Returned findings count" },
];

export const premarketContextMeta: SkillMeta = {
  id: "premarketContext",
  version: "1.0.0",
  kind: "label",
  title: "Premarket context",
  description:
    "Read-only requested-session Bridge context at the visible closed-bar cutoff. Missing, future or incompatible artifacts are unavailable; research is decision-time qualified. Bundle mode remains simulated pending operational acceptance.",
  status: "active",
  params: findingsParams,
  outputs: premarketOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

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

const eodReviewOutputs: readonly OutputSpec[] = [
  { key: "plannedLevelsCount", type: "number", label: "Planned canonical levels count" },
  { key: "adrZonesCount", type: "number", label: "ADR zones count" },
  { key: "tradesCount", type: "number", label: "Simulated trades count" },
  { key: "wins", type: "number", label: "Winning simulated trades" },
  { key: "losses", type: "number", label: "Losing simulated trades" },
  { key: "scratches", type: "number", label: "Scratch simulated trades" },
  { key: "totalNetR", type: "number", label: "Total simulated net R" },
];

export const eodReviewMeta: SkillMeta = {
  id: "eodReview",
  version: "1.0.0",
  kind: "label",
  title: "EOD review (authorized records required)",
  description:
    "Unavailable until the authenticated consumer supplies authorized session trade records. Never substitutes an empty trade array or infers an empty trading day. Explicit simulated builders remain separate.",
  status: "degraded",
  params: findingsParams,
  outputs: eodReviewOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

function computeEodReview(ctx: SkillContext): SkillResult {
  const request = requestedContext(ctx);
  if (!request) return preflightContext(ctx) as Exclude<SkillPreflight, { ok: true }>;
  return {
    ok: false,
    reason: "coverage",
    detail: `Authorized session trade context has not been supplied for ${request.symbol} ${request.sessionDate} at ${request.asOf}; an absent trade list is not a verified empty session. Use the explicit simulated builder only for demonstrations.`,
  };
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
