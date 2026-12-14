// Wave 25 F2: turn the levels engine's computed levels for a session into the drawings an
// agent-composed chart carries — shelves where levels crowd, lines where they stand alone.
// Pure function over engine output; no I/O. The clustering practice is the owner's TradingView
// markup (Grok Bot's rules, relayed 2026-12-04): levels within ~5 pts of each other are drawn
// as ONE zone with a combined label ("ONH / ADR inner hi"), a lone level stays a line, and the
// whole markup is held to a small object budget with far levels cut.
import type { LevelRole } from "../chart-levels.ts";
import type { ChartExtent, ChartLevelInput, ChartShelfInput } from "./document.ts";

/** One computed level, as the engine states it (key, short label, price, role vs the center). */
export interface ClusterLevelInput extends ChartExtent {
  key: string;
  label: string;
  price: number;
  role: LevelRole;
}

export interface ClusterShelvesOptions {
  /** The price the drawing budget measures distance from (see clusterShelves). */
  center: number;
  /** Levels chaining within this many points merge into one shelf. Default 5. */
  thresholdPoints?: number;
  /** Max drawn objects, shelves and lines together. Default 14. */
  maxObjects?: number;
}

/** One level the budget removed, named so the cut is never silent. */
export interface ClusteredCut {
  key: string;
  label: string;
  price: number;
  /** Whether the level was drawn as part of a shelf or as a line when it was cut. */
  as: "shelf" | "line";
}

export interface ClusteredDrawings {
  /** Shelves, highest first. Entries are document-ready (`layers.shelves`). */
  shelves: ChartShelfInput[];
  /** Lone levels, highest first. Entries are document-ready (`layers.levels`). */
  lines: ChartLevelInput[];
  /** Levels the budget cut, farthest object first. Empty when nothing was cut. */
  cut: ClusteredCut[];
}

export const DEFAULT_CLUSTER_THRESHOLD_POINTS = 5;
export const DEFAULT_CLUSTER_MAX_OBJECTS = 14;

// Same rank order the level lines use when one price carries several levels (chart-levels.ts).
const ROLE_RANK: Record<LevelRole, number> = { adr: 3, resistance: 2, support: 2, neutral: 1 };

interface Cluster {
  members: ClusterLevelInput[];
  low: number;
  high: number;
}

type Drawing =
  | { kind: "shelf"; shelf: ChartShelfInput; members: ClusterLevelInput[]; low: number; high: number }
  | { kind: "line"; line: ChartLevelInput; members: ClusterLevelInput[]; low: number; high: number };

const distanceFrom = (center: number, low: number, high: number): number =>
  center < low ? low - center : center > high ? center - high : 0;

/**
 * Cluster computed levels into shelves and lines.
 *
 * The rule, precisely: levels are sorted by price, highest first. Walking down, a level joins
 * the cluster above it when the gap to the previous level's price is at most `thresholdPoints`
 * — single-linkage chaining, so a shelf can span more than the threshold end to end when each
 * step is within it. A cluster covering two or more distinct prices becomes one shelf spanning
 * its lowest to highest price, its label the members' labels joined " / " (highest first) and
 * its constituents those same labels in that order. A cluster at a single price (exact
 * duplicates) stays one line carrying the joined label, as the level lines already merge
 * same-price levels; a lone level stays a line untouched.
 *
 * The budget then applies to the drawings together: while shelves + lines exceed
 * `maxObjects`, the drawing farthest from `center` is cut — a line's distance is its price's,
 * a shelf's is the distance to its nearer edge (zero when the center sits inside it). Ties cut
 * the higher drawing first, so the result is deterministic. Every cut level is reported in
 * `cut`, farthest first; nothing is dropped silently.
 *
 * `center` is the price the chart is read against — the pipeline passes the same reference it
 * resolves level roles against (the trade's entry price, else the window's first or last
 * close), so the budget keeps what is near the decision, not what is near the page.
 */
/** Joint extent of clustered members (docs/42 gap 1): the combined drawing exists only where
 * every member exists — from the latest start/origin, to the earliest end. Origin is claimed
 * only when every member states known_at (latest wins). Null when the members never coexist,
 * in which case they must not merge into one drawing. */
function jointExtent(members: readonly ClusterLevelInput[]): ChartExtent | null {
  const starts = members.flatMap((m) => [m.from, m.known_at].filter((v): v is string => v !== undefined).map(Date.parse));
  const ends = members.flatMap((m) => (m.to ? [Date.parse(m.to)] : []));
  const from = starts.length ? Math.max(...starts) : undefined;
  const to = ends.length ? Math.min(...ends) : undefined;
  if (from !== undefined && to !== undefined && from >= to) return null;
  const knownAt = members.every((m) => m.known_at !== undefined)
    ? Math.max(...members.map((m) => Date.parse(m.known_at!))) : undefined;
  return {
    ...(from !== undefined ? { from: new Date(from).toISOString() } : {}),
    ...(to !== undefined ? { to: new Date(to).toISOString() } : {}),
    ...(knownAt !== undefined ? { known_at: new Date(knownAt).toISOString() } : {}),
  };
}

export function clusterShelves(levels: readonly ClusterLevelInput[], options: ClusterShelvesOptions): ClusteredDrawings {
  const threshold = options.thresholdPoints !== undefined && Number.isFinite(options.thresholdPoints) && options.thresholdPoints > 0
    ? options.thresholdPoints : DEFAULT_CLUSTER_THRESHOLD_POINTS;
  const maxObjects = options.maxObjects !== undefined && Number.isFinite(options.maxObjects)
    ? Math.max(0, Math.floor(options.maxObjects)) : DEFAULT_CLUSTER_MAX_OBJECTS;

  const sorted = [...levels].sort((a, b) => b.price - a.price);
  const clusters: Cluster[] = [];
  for (const level of sorted) {
    const current = clusters.at(-1);
    if (current && current.low - level.price <= threshold) {
      current.members.push(level);
      current.low = level.price;
    } else {
      clusters.push({ members: [level], low: level.price, high: level.price });
    }
  }

  const drawings: Drawing[] = clusters.flatMap((cluster): Drawing[] => {
    const joined = cluster.members.map((member) => member.label).join(" / ");
    const extent = jointExtent(cluster.members);
    if (extent === null) {
      // Members never coexist in time: keep each as its own line with its own extent.
      return cluster.members.map((member) => ({
        kind: "line" as const,
        line: {
          price: member.price, label: member.label, role: member.role,
          ...(member.from || member.known_at ? { from: member.from ?? member.known_at } : {}),
          ...(member.to ? { to: member.to } : {}),
          ...(member.known_at ? { known_at: member.known_at } : {}),
        },
        members: [member], low: member.price, high: member.price,
      }));
    }
    if (cluster.members.length > 1 && cluster.high > cluster.low) {
      return [{
        kind: "shelf",
        shelf: { low: cluster.low, high: cluster.high, label: joined, constituents: cluster.members.map((member) => member.label), ...extent },
        members: cluster.members, low: cluster.low, high: cluster.high,
      }];
    }
    const role = cluster.members.reduce((best, member) => (ROLE_RANK[member.role] > ROLE_RANK[best] ? member.role : best), cluster.members[0].role);
    return [{
      kind: "line",
      line: { price: cluster.high, label: joined, role, ...extent },
      members: cluster.members, low: cluster.low, high: cluster.high,
    }];
  });

  const cut: ClusteredCut[] = [];
  const byDistance = [...drawings].sort((a, b) =>
    distanceFrom(options.center, b.low, b.high) - distanceFrom(options.center, a.low, a.high) || b.high - a.high);
  const cutSet = new Set<Drawing>(byDistance.slice(0, Math.max(0, drawings.length - maxObjects)));
  for (const drawing of byDistance) {
    if (!cutSet.has(drawing)) continue;
    for (const member of drawing.members) cut.push({ key: member.key, label: member.label, price: member.price, as: drawing.kind });
  }
  const kept = drawings.filter((drawing) => !cutSet.has(drawing));
  return {
    shelves: kept.filter((d): d is Extract<Drawing, { kind: "shelf" }> => d.kind === "shelf").map((d) => d.shelf),
    lines: kept.filter((d): d is Extract<Drawing, { kind: "line" }> => d.kind === "line").map((d) => d.line),
    cut,
  };
}
