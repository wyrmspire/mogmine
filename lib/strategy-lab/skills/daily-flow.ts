import { buildEodReviewSummary } from "../../daily-flow/eod-review-summary.ts";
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
    "Read-only simulated premarket context bundle combining canonical Bridge levelset-5 levels, ADR zones, and research findings.",
  status: "active",
  params: findingsParams,
  outputs: premarketOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

function preflightAlwaysOk(_ctx: SkillContext): SkillPreflight {
  return { ok: true };
}

function computePremarketContext(ctx: SkillContext): SkillResult {
  const findingsStatus =
    typeof ctx.params.findingsStatus === "string" ? ctx.params.findingsStatus : "all";
  const findingsLimit =
    typeof ctx.params.findingsLimit === "number" ? ctx.params.findingsLimit : 5;

  const bundle = buildPremarketContextBundle({
    findingsStatus,
    findingsLimit,
  });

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
  };
}

export const premarketContextSkill: Skill = {
  meta: premarketContextMeta,
  preflight: preflightAlwaysOk,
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
  title: "EOD simulated review",
  description:
    "Read-only end-of-day simulated review summary reusing the premarket context bundle, explicitly marked mode: simulated.",
  status: "active",
  params: findingsParams,
  outputs: eodReviewOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

function computeEodReview(ctx: SkillContext): SkillResult {
  const findingsStatus =
    typeof ctx.params.findingsStatus === "string" ? ctx.params.findingsStatus : "all";
  const findingsLimit =
    typeof ctx.params.findingsLimit === "number" ? ctx.params.findingsLimit : 5;

  const premarket = buildPremarketContextBundle({
    findingsStatus,
    findingsLimit,
  });
  const summary = buildEodReviewSummary({
    premarket,
    trades: [],
  });

  return {
    ok: true,
    values: {
      mode: summary.mode,
      sessionDate: summary.sessionDate,
      plannedLevelsCount: summary.plannedLevelsCount,
      adrZonesCount: summary.adrZonesCount,
      tradesCount: summary.tradesCount,
      wins: summary.wins,
      losses: summary.losses,
      scratches: summary.scratches,
      totalNetR: summary.totalNetR,
      summaryMarkdown: summary.summaryMarkdown,
      summaryJson: JSON.stringify(summary),
    },
  };
}

export const eodReviewSkill: Skill = {
  meta: eodReviewMeta,
  preflight: preflightAlwaysOk,
  compute: computeEodReview,
};

export const DAILY_FLOW_SKILLS: readonly Skill[] = [
  premarketContextSkill,
  eodReviewSkill,
];
