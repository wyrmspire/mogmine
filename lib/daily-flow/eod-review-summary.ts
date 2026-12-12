import type { PremarketContextBundle } from "./premarket-context.ts";

export interface SimulatedTradeRecord {
  id: string;
  symbol: string;
  side: "long" | "short";
  entryPrice: number;
  exitPrice: number;
  stopPrice: number;
  netR: number;
  levelKey?: string;
  note?: string;
}

export interface EodReviewInput {
  premarket: PremarketContextBundle;
  trades: SimulatedTradeRecord[];
  coachNotes?: string[];
}

export interface EodReviewSummary {
  mode: "simulated";
  sessionDate: string;
  plannedLevelsCount: number;
  adrZonesCount: number;
  findingsReferenced: string[];
  tradesCount: number;
  wins: number;
  losses: number;
  scratches: number;
  totalNetR: number;
  interactionEvent: string | null;
  coachingPrompts: string[];
  summaryMarkdown: string;
}

/**
 * Produces a bounded EOD review summary for simulated mode by reusing the
 * premarket context bundle, simulated trade records, and interaction facts.
 */
export function buildEodReviewSummary(input: EodReviewInput): EodReviewSummary {
  const { premarket, trades, coachNotes = [] } = input;

  let wins = 0;
  let losses = 0;
  let scratches = 0;
  let totalNetR = 0;

  for (const t of trades) {
    totalNetR += t.netR;
    if (t.netR > 0) wins += 1;
    else if (t.netR < 0) losses += 1;
    else scratches += 1;
  }

  const roundedNetR = Math.round(totalNetR * 100) / 100;
  const findingsReferenced = premarket.findings.entries.map((f) => f.id);
  const interactionEvent =
    premarket.interaction && premarket.interaction.ok
      ? `${String(premarket.interaction.values.candleRelation ?? "observed")} (${String(premarket.interaction.values.latestClose ?? "unknown")})`
      : null;

  const coachingPrompts: string[] = [];
  if (trades.length === 0) {
    coachingPrompts.push("No simulated trades captured; review whether setups met premarket level criteria.");
  } else {
    if (losses > wins) {
      coachingPrompts.push("Review losing simulated trades against canonical level proximity and ADR zones.");
    }
    if (interactionEvent) {
      coachingPrompts.push(`Compare trade timing against observed level interaction (${interactionEvent}).`);
    }
  }
  for (const note of coachNotes) {
    if (note.trim().length > 0) coachingPrompts.push(note.trim());
  }

  const lines: string[] = [
    `# EOD Simulated Review — ${premarket.sessionDate}`,
    `- Mode: simulated (hypothetical; isolated from executed trades)`,
    `- Planned canonical levels: ${premarket.canonicalLevels.length} | ADR zones: ${premarket.adrZones.length}`,
    `- Findings referenced: ${findingsReferenced.length > 0 ? findingsReferenced.join(", ") : "none"}`,
    `- Trades: ${trades.length} (${wins}W / ${losses}L / ${scratches}S) | Net R: ${roundedNetR >= 0 ? "+" : ""}${roundedNetR}R`,
    `- Level interaction: ${interactionEvent ?? "none"}`,
  ];

  if (coachingPrompts.length > 0) {
    lines.push("- Coaching prompts:");
    for (const p of coachingPrompts) {
      lines.push(`  - ${p}`);
    }
  }

  return {
    mode: "simulated",
    sessionDate: premarket.sessionDate,
    plannedLevelsCount: premarket.canonicalLevels.length,
    adrZonesCount: premarket.adrZones.length,
    findingsReferenced,
    tradesCount: trades.length,
    wins,
    losses,
    scratches,
    totalNetR: roundedNetR,
    interactionEvent,
    coachingPrompts,
    summaryMarkdown: lines.join("\n"),
  };
}
