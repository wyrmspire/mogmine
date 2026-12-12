import {
  getAdrZones,
  getCanonicalLevels,
  loadBridgeLevelset,
  type BridgeLevelsetArtifact,
  type CanonicalAdrZone,
  type CanonicalBridgeLevel,
} from "../bridge-artifacts/levelset-loader.ts";
import {
  runResearchFindings,
  type CompactFindingEntry,
} from "../strategy-lab/skills/findings.ts";
import { levelInteraction } from "../strategy-lab/skills/interaction.ts";
import type { SkillContext, SkillResult } from "../strategy-lab/types.ts";

export interface PremarketContextOptions {
  bridgeLevelsetId?: string;
  findingsTopic?: string;
  findingsStatus?: string;
  findingsLimit?: number;
  interactionContext?: SkillContext;
}

export interface PremarketContextBundle {
  mode: "simulated";
  sessionDate: string;
  cutoffAsOf: string;
  provenance: BridgeLevelsetArtifact["provenance"];
  adrValue: number;
  anchorGlobexOpen: number;
  canonicalLevels: CanonicalBridgeLevel[];
  adrZones: CanonicalAdrZone[];
  findings: {
    totalMatched: number;
    returned: number;
    entries: CompactFindingEntry[];
  };
  interaction: SkillResult | null;
  summaryLines: string[];
}

/**
 * Builds a bounded premarket context bundle for simulated mode by combining
 * canonical Bridge levelset-5 levels/ADR zones, research findings, and an
 * optional `levelInteraction@1` observation.
 */
export function buildPremarketContextBundle(
  options: PremarketContextOptions = {},
): PremarketContextBundle {
  const artifact = loadBridgeLevelset(options.bridgeLevelsetId);
  const canonicalLevels = getCanonicalLevels(artifact);
  const adrZones = getAdrZones(artifact);
  const findings = runResearchFindings({
    topic: options.findingsTopic,
    status: options.findingsStatus ?? "all",
    limit: options.findingsLimit ?? 5,
  });

  let interaction: SkillResult | null = null;
  if (options.interactionContext) {
    const preflight = levelInteraction.preflight(options.interactionContext);
    interaction = preflight.ok
      ? levelInteraction.compute(options.interactionContext)
      : preflight;
  }

  const summaryLines: string[] = [
    `Session ${artifact.session_date} (cutoff ${artifact.cutoff_as_of}, ADR ${artifact.adr.value.toFixed(2)}, Globex open ${artifact.adr.anchor_globex_open.toFixed(2)})`,
    `Canonical levels: ${canonicalLevels.length} loaded; ADR proximity zones: ${adrZones.length}`,
    `Research findings: ${findings.returned} of ${findings.totalMatched} matched`,
  ];

  if (interaction) {
    if (interaction.ok) {
      summaryLines.push(
        `Level interaction (${String(options.interactionContext?.params.level ?? "unknown")}): ${String(interaction.values.candleRelation ?? "observed")} (latest close ${String(interaction.values.latestClose ?? "unknown")})`,
      );
    } else {
      summaryLines.push(`Level interaction withheld: ${interaction.reason} — ${interaction.detail}`);
    }
  }

  return {
    mode: "simulated",
    sessionDate: artifact.session_date,
    cutoffAsOf: artifact.cutoff_as_of,
    provenance: artifact.provenance,
    adrValue: artifact.adr.value,
    anchorGlobexOpen: artifact.adr.anchor_globex_open,
    canonicalLevels,
    adrZones,
    findings,
    interaction,
    summaryLines,
  };
}
