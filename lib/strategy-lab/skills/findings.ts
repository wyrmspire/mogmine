import {
  DEFAULT_FINDINGS_LIMIT,
  MAX_FINDINGS_LIMIT,
  queryBridgeFindings,
  type BridgeFindingEntry,
} from "../../bridge-artifacts/findings-loader.ts";
import type { OutputSpec, ParamSpec, Skill, SkillContext, SkillMeta, SkillPreflight, SkillResult } from "../types.ts";

export interface CompactFindingEntry {
  id: string;
  title: string;
  citation: string;
  provenance: BridgeFindingEntry["provenance"];
  evidence_grade: string;
  status: string;
  limitations: string;
  published_at?: string | null;
  promotion_status?: string;
  supersession?: string | null;
  use?: string;
  closed_line?: string;
}

export interface ResearchFindingsResult {
  totalMatched: number;
  returned: number;
  entries: CompactFindingEntry[];
  sourceCommit: string;
  knowledgeMode: "current" | "decision-time";
  withheldForKnowledgeTime: number;
  notice: string;
}

export function runResearchFindings(options: {
  topic?: string;
  status?: string;
  limit?: number;
  knowledgeMode?: "current" | "decision-time";
  asOf?: string;
} = {}): ResearchFindingsResult {
  const res = queryBridgeFindings({
    topic: options.topic,
    status: options.status === "all" ? undefined : options.status,
    limit: options.limit,
    knowledgeMode: options.knowledgeMode,
    asOf: options.asOf,
  });

  return {
    totalMatched: res.totalMatched,
    returned: res.returned,
    sourceCommit: res.sourceCommit, knowledgeMode: res.knowledgeMode,
    withheldForKnowledgeTime: res.withheldForKnowledgeTime, notice: res.notice,
    entries: res.entries.map((entry) => ({
      id: entry.id,
      title: entry.title,
      citation: entry.citation,
      provenance: entry.provenance,
      evidence_grade: entry.evidence_grade,
      status: entry.status,
      limitations: entry.limitations,
      published_at: entry.published_at, promotion_status: entry.promotion_status,
      supersession: entry.supersession, use: entry.use, closed_line: entry.closed_line,
    })),
  };
}

const params: readonly ParamSpec[] = [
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

const outputs: readonly OutputSpec[] = [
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
  params,
  outputs,
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "bar-close",
};

function preflight(_ctx: SkillContext): SkillPreflight {
  return { ok: true };
}

function compute(ctx: SkillContext): SkillResult {
  const topic = typeof ctx.params.topic === "string" && ctx.params.topic !== "all" ? ctx.params.topic : undefined;
  const status = typeof ctx.params.status === "string" ? ctx.params.status : "all";
  const limit = typeof ctx.params.limit === "number" ? ctx.params.limit : DEFAULT_FINDINGS_LIMIT;
  const knowledgeMode = ctx.params.knowledgeMode === "decision-time" ? "decision-time" : "current";
  const lastOpen = knowledgeMode === "decision-time" ? ctx.series?.time?.[ctx.i] : undefined;
  const asOf = typeof lastOpen === "number" && Number.isFinite(lastOpen) ? new Date(lastOpen + 60_000).toISOString() : undefined;
  if (knowledgeMode === "decision-time" && !asOf) return { ok: false, reason: "coverage", detail: "Decision-time findings require a visible decision bar; no historical clock is inferred." };
  const result = runResearchFindings({ topic, status, limit, knowledgeMode, asOf });
  return {
    ok: true,
    values: {
      totalMatched: result.totalMatched,
      returned: result.returned,
      entriesJson: JSON.stringify(result.entries),
      sourceCommit: result.sourceCommit, knowledgeMode: result.knowledgeMode,
      withheldForKnowledgeTime: result.withheldForKnowledgeTime, knowledgeNotice: result.notice,
    },
  };
}

export const researchFindingsSkill: Skill = {
  meta: researchFindingsMeta,
  preflight,
  compute,
};
