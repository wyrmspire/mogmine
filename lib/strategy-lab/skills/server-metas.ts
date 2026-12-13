// Metadata for skills whose compute reads Bridge artifacts from disk (node:fs via
// lib/bridge-artifacts/*-loader.ts). Kept pure and client-safe so the browser registry
// can list/validate these skills without bundling server-only loaders. The real
// implementations live in findings.ts / interaction.ts / daily-flow.ts and are wired
// in registry-server.ts; registry.ts carries unavailable stubs for the browser.
import { DEFAULT_FINDINGS_LIMIT, MAX_FINDINGS_LIMIT } from "../../bridge-artifacts/findings-constants.ts";
import type { OutputSpec, ParamSpec, SkillMeta } from "../types.ts";

const LEVELS = ["pdh_globex", "pdl_globex", "pdh_rth", "pdl_rth", "pdc", "onh", "onl", "rth_open", "or_high", "or_low", "or_mid"] as const;

const findingsParams: readonly ParamSpec[] = [
  { key: "topic", type: "enum", default: "all", options: ["all", "ADR", "settlement", "rejection", "retest", "structure", "capacity", "volume", "timing", "data"], label: "Research topic" },
  { key: "knowledgeMode", type: "enum", default: "current", options: ["current", "decision-time"], label: "Current knowledge or publication-time-qualified historical findings" },
  {
    key: "status",
    type: "enum",
    default: "all",
    options: ["all", "observation", "CLOSED", "completed", "failed", "aborted", "OPEN", "ACTIVE", "REJECTED"],
    label: "Filter by finding status",
  },
  {
    key: "limit",
    type: "integer",
    default: DEFAULT_FINDINGS_LIMIT,
    min: 1,
    max: MAX_FINDINGS_LIMIT,
    label: "Maximum number of findings to return",
  },
];

const findingsOutputs: readonly OutputSpec[] = [
  { key: "totalMatched", type: "number", label: "Total matching findings" },
  { key: "returned", type: "number", label: "Returned findings count" },
];

export const researchFindingsMeta: SkillMeta = {
  id: "researchFindings",
  version: "1.0.0",
  kind: "label",
  title: "Research findings",
  description: "Retrieve the authoritative Bridge claim ledger and LAB run references with grades, citations, closure/supersession and promotion limits. Current knowledge is labelled; decision-time mode withholds unknown publication clocks.",
  status: "active",
  params: findingsParams,
  outputs: findingsOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};


export const levelInteractionMeta: SkillMeta = {
    id: "levelInteraction", version: "1.0.0", kind: "feature", title: "Three-bar level interaction",
    description: "Closed 5m price interaction at an existing static level: three touches/close positions, inside/outside/equal range, opposite-body engulfing, signed close travel and raw volume. Descriptive Bridge-style facts, not a signal.",
    status: "active", knownAt: "bar-close",
    needs: { baseTimeframe: "1m", lookbackMinutes: 20, priorSessions: 4, volume: false },
    params: [{ key: "level", type: "enum", default: "pdh_globex", options: LEVELS, label: "Existing static level" }],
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
  };

const dailyFlowFindingsParams: readonly ParamSpec[] = [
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
  params: dailyFlowFindingsParams,
  outputs: premarketOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};


const eodReviewOutputs: readonly OutputSpec[] = [
  { key: "sessionState", type: "category", label: "Session state", categories: ["verified-empty", "has-trades"] },
  { key: "sessionClosed", type: "boolean", label: "Session closed at the decision time" },
  { key: "workspace", type: "category", label: "Workspace", categories: ["trading", "practice"] },
  { key: "tradesCount", type: "number", label: "Trades entered by the decision time" },
  { key: "closedCount", type: "number", label: "Trades closed by the decision time" },
  { key: "openCount", type: "number", label: "Trades still open at the decision time" },
  { key: "wins", type: "number", label: "Winning closed trades" },
  { key: "losses", type: "number", label: "Losing closed trades" },
  { key: "scratches", type: "number", label: "Scratch closed trades" },
  { key: "unknownResultCount", type: "number", label: "Closed trades with no computable R" },
  { key: "totalResultR", type: "number", unit: "r", label: "Total gross result in R (before fees); null when any closed trade is unknown" },
  { key: "plannedLevelsCount", type: "number", label: "Planned canonical levels count (null without Bridge levels)" },
  { key: "adrZonesCount", type: "number", label: "ADR zones count (null without Bridge levels)" },
];

export const eodReviewMeta: SkillMeta = {
  id: "eodReview",
  version: "1.1.0",
  kind: "label",
  title: "EOD review of real session trades",
  description:
    "Read-only summary of the owner's real journal trades for the requested session, as of the decision time: later entries are left out and trades not yet exited are open. Needs a point-in-time request (not trade_id). A verified empty session is reported as such; an absent trade read is unavailable. Results are gross R, before fees. Bridge level counts are null when levels are missing.",
  status: "active",
  params: dailyFlowFindingsParams,
  outputs: eodReviewOutputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

