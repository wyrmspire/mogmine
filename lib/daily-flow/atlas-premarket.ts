import {
  getDrawnEntries,
  getNotDrawnEntries,
  loadAtlasMap,
  type CanonicalAtlasEntry,
  type NotDrawnConstituent,
} from "../bridge-artifacts/atlas-map-loader.ts";

export interface AtlasPremarketPlan {
  mode: "simulated";
  artifactId: string;
  session: string;
  gate: string;
  referencePrice: number;
  referenceLabel: string;
  containingZones: CanonicalAtlasEntry[];
  firstObstacleAbove: CanonicalAtlasEntry | null;
  firstObstacleBelow: CanonicalAtlasEntry | null;
  adrHigh: number | null;
  adrLow: number | null;
  adrRoomAbove: number | null;
  adrRoomBelow: number | null;
  drawnCount: number;
  notDrawn: NotDrawnConstituent[];
  /** Producer's own withheld count (cut_reason "withheld" only). */
  withheldCount: number;
  /** True when every drawn entry was known at or before the gate. */
  allKnownByGate: boolean;
  cantTell: string | null;
  summaryLines: string[];
}

function edgeAbove(entry: CanonicalAtlasEntry): number {
  return entry.low;
}
function edgeBelow(entry: CanonicalAtlasEntry): number {
  return entry.high;
}

/**
 * The Mine consumer for a frozen Bridge atlas map: a bounded
 * premarket plan view over one pinned DEV session. Where the gate
 * reference price sits (containing zone, first obstacle each side),
 * ADR capacity left, and what the producer withheld — all read from
 * the transported artifact, nothing recomputed from bars here.
 * Settlement (SETTLE-formula, D-015 formula, never official) and
 * prior RTH close (PDC-R) stay distinct entries, as produced.
 */
export function buildAtlasPremarketPlan(artifactId: string): AtlasPremarketPlan {
  const map = loadAtlasMap(artifactId);
  const entries = getDrawnEntries(map);
  const notDrawn = getNotDrawnEntries(map);
  const withheldCount = notDrawn.filter((c) => c.cutReason === "withheld").length;
  const ref = map.reference_price;
  const gateMs = Date.parse(map.gate);

  const containingZones = entries.filter(
    (e) => e.kind === "zone" && e.low <= ref && ref <= e.high,
  );
  const above = entries
    .filter((e) => edgeAbove(e) > ref)
    .sort((a, b) => edgeAbove(a) - edgeAbove(b));
  const below = entries
    .filter((e) => edgeBelow(e) < ref)
    .sort((a, b) => edgeBelow(b) - edgeBelow(a));

  const adrHighEntry = entries.find((e) => e.scope === "ADR-H");
  const adrLowEntry = entries.find((e) => e.scope === "ADR-L");
  const adrHigh = adrHighEntry ? adrHighEntry.low : null;
  const adrLow = adrLowEntry ? adrLowEntry.low : null;

  const allKnownByGate = entries.every((e) => Date.parse(e.knownAt) <= gateMs);

  let cantTell: string | null = null;
  if (!Number.isFinite(ref)) cantTell = "reference price missing from the map";
  else if (entries.length === 0) cantTell = "map has no drawn entries to plan against";

  const fmt = (n: number) => n.toFixed(2);
  const summaryLines: string[] = [
    `Session ${map.session} ${map.window} (gate ${map.gate}, atlas ${map.atlas_version}, contract ${map.contract})`,
    `Reference ${fmt(ref)} (${map.reference_label})`,
    containingZones.length > 0
      ? `Inside zone: ${containingZones.map((z) => `${z.scope} ${fmt(z.low)}-${fmt(z.high)}`).join(", ")}`
      : "Inside zone: none — price sits between drawn zones",
    above[0]
      ? `First obstacle above: ${above[0].scope} at ${fmt(edgeAbove(above[0]))} (+${fmt(edgeAbove(above[0]) - ref)})`
      : "First obstacle above: none drawn",
    below[0]
      ? `First obstacle below: ${below[0].scope} at ${fmt(edgeBelow(below[0]))} (-${fmt(ref - edgeBelow(below[0]))})`
      : "First obstacle below: none drawn",
    adrHigh !== null && adrLow !== null
      ? `ADR room: +${fmt(adrHigh - ref)} to ADR-H ${fmt(adrHigh)}, -${fmt(ref - adrLow)} to ADR-L ${fmt(adrLow)} (ADR ${fmt(map.adr_pts)})`
      : "ADR room: ADR-H/ADR-L not drawn on this map",
    `Not drawn by producer: ${notDrawn.length} constituents named in the plan record (${withheldCount} withheld, the rest superseded/capped/research-only cuts)`,
    allKnownByGate
      ? "Known-at check: every drawn entry was known at or before the gate"
      : "Known-at check: FAILED — a drawn entry postdates the gate",
  ];
  if (cantTell) summaryLines.push(`Can't tell: ${cantTell}`);

  return {
    mode: "simulated",
    artifactId,
    session: map.session,
    gate: map.gate,
    referencePrice: ref,
    referenceLabel: map.reference_label,
    containingZones,
    firstObstacleAbove: above[0] ?? null,
    firstObstacleBelow: below[0] ?? null,
    adrHigh,
    adrLow,
    adrRoomAbove: adrHigh !== null ? adrHigh - ref : null,
    adrRoomBelow: adrLow !== null ? ref - adrLow : null,
    drawnCount: entries.length,
    notDrawn,
    withheldCount,
    allKnownByGate,
    cantTell,
    summaryLines,
  };
}
