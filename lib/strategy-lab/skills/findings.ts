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
}

export interface ResearchFindingsResult {
  totalMatched: number;
  returned: number;
  entries: CompactFindingEntry[];
}

export function runResearchFindings(options: {
  topic?: string;
  status?: string;
  limit?: number;
} = {}): ResearchFindingsResult {
  const res = queryBridgeFindings({
    topic: options.topic,
    status: options.status === "all" ? undefined : options.status,
    limit: options.limit,
  });

  return {
    totalMatched: res.totalMatched,
    returned: res.returned,
    entries: res.entries.map((entry) => ({
      id: entry.id,
      title: entry.title,
      citation: entry.citation,
      provenance: entry.provenance,
      evidence_grade: entry.evidence_grade,
      status: entry.status,
      limitations: entry.limitations,
    })),
  };
}

const params: readonly ParamSpec[] = [
  {
    key: "status",
    type: "enum",
    default: "all",
    options: ["all", "CLOSED", "completed", "OPEN", "ACTIVE", "REJECTED"],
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
  description: "Query vendored MogBridge research findings with citation, provenance, evidence grade, status, and limitations.",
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
  const status = typeof ctx.params.status === "string" ? ctx.params.status : "all";
  const limit = typeof ctx.params.limit === "number" ? ctx.params.limit : DEFAULT_FINDINGS_LIMIT;
  const result = runResearchFindings({ status, limit });
  return {
    ok: true,
    values: {
      totalMatched: result.totalMatched,
      returned: result.returned,
      entriesJson: JSON.stringify(result.entries),
    },
  };
}

export const researchFindingsSkill: Skill = {
  meta: researchFindingsMeta,
  preflight,
  compute,
};
