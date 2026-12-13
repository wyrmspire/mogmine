// Wave 25 F2: clustered shelves from engine levels. The fixture is the 2026-11-23 session's
// level set as the engine states it — PDC 7197.25, PP 7104, R1 7309.75, R2 7422.50, S1 6991.25,
// PDH 7216.50, PDL 6898, ADR High 7117.75, ADR Low 6927.75 are the values verified live against
// that session; ONH, ONL and the ADR inner bands are representative placements so the clusters
// a human would draw (Grok's ~5pt rule on the owner's TradingView markup) are exercised.
import test from "node:test";
import assert from "node:assert/strict";
import { clusterShelves } from "../chart-svg/cluster.ts";
import type { ClusterLevelInput } from "../chart-svg/cluster.ts";
import { parseChartDocument } from "../chart-svg/document.ts";
import { buildChart } from "../chart-svg/pipeline.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { AgentLevelsPayload } from "../agent/levels.ts";
import type { Candle } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

/** Trade B's entry price: the center the Nov 23 chart is read against. */
const CENTER = 7268;

const NOV23: ClusterLevelInput[] = [
  { key: "r2", label: "R2", price: 7422.50, role: "resistance" },
  { key: "r1", label: "R1", price: 7309.75, role: "resistance" },
  { key: "pdh_globex", label: "PDH", price: 7216.50, role: "support" },
  { key: "onh", label: "ONH", price: 7213.00, role: "support" },
  { key: "pdc", label: "PDC", price: 7197.25, role: "neutral" },
  { key: "adr_high", label: "ADR High", price: 7117.75, role: "adr" },
  { key: "adr_inner_high", label: "ADR inner high", price: 7114.25, role: "adr" },
  { key: "pp", label: "PP", price: 7104.00, role: "neutral" },
  { key: "s1", label: "S1", price: 6991.25, role: "support" },
  { key: "adr_low", label: "ADR Low", price: 6927.75, role: "adr" },
  { key: "onl", label: "ONL", price: 6901.50, role: "support" },
  { key: "pdl_globex", label: "PDL", price: 6898.00, role: "support" },
];

test("nov 23 set: crowded levels become shelves with combined labels, lone levels stay lines", () => {
  const out = clusterShelves(NOV23, { center: CENTER });
  assert.deepEqual(out.shelves, [
    { low: 7213, high: 7216.5, label: "PDH / ONH", constituents: ["PDH", "ONH"] },
    { low: 7114.25, high: 7117.75, label: "ADR High / ADR inner high", constituents: ["ADR High", "ADR inner high"] },
    { low: 6898, high: 6901.5, label: "ONL / PDL", constituents: ["ONL", "PDL"] },
  ]);
  assert.deepEqual(out.lines.map((line) => [line.price, line.label]), [
    [7422.5, "R2"], [7309.75, "R1"], [7197.25, "PDC"], [7104, "PP"], [6991.25, "S1"], [6927.75, "ADR Low"],
  ]);
  assert.deepEqual(out.cut, []);
});

test("clustering chains transitively: each step within the threshold, the span beyond it", () => {
  const levels: ClusterLevelInput[] = [
    { key: "a", label: "A", price: 100, role: "resistance" },
    { key: "b", label: "B", price: 96, role: "resistance" },
    { key: "c", label: "C", price: 92, role: "resistance" },
  ];
  const out = clusterShelves(levels, { center: 50, thresholdPoints: 5 });
  assert.deepEqual(out.shelves, [{ low: 92, high: 100, label: "A / B / C", constituents: ["A", "B", "C"] }]);
  assert.deepEqual(out.lines, []);
});

test("the threshold is configurable: at 1 point the nov 23 crowds separate into lines", () => {
  const out = clusterShelves(NOV23, { center: CENTER, thresholdPoints: 1 });
  assert.deepEqual(out.shelves, []);
  assert.equal(out.lines.length, NOV23.length);
});

test("a wider threshold pulls pdc into the pdh shelf and pp into the adr shelf", () => {
  const out = clusterShelves(NOV23, { center: CENTER, thresholdPoints: 20 });
  assert.deepEqual(out.shelves.map((shelf) => shelf.label), ["PDH / ONH / PDC", "ADR High / ADR inner high / PP", "ONL / PDL"]);
});

test("no-cluster case: levels farther apart than the threshold all stay lines", () => {
  const levels: ClusterLevelInput[] = [
    { key: "a", label: "A", price: 100, role: "resistance" },
    { key: "b", label: "B", price: 90, role: "neutral" },
    { key: "c", label: "C", price: 80, role: "support" },
  ];
  const out = clusterShelves(levels, { center: 90 });
  assert.deepEqual(out.shelves, []);
  assert.deepEqual(out.lines.map((line) => line.label), ["A", "B", "C"]);
  assert.deepEqual(out.cut, []);
});

test("levels at the identical price merge into one line with the joined label, never a shelf", () => {
  const levels: ClusterLevelInput[] = [
    { key: "pdh_globex", label: "PDH", price: 5000, role: "neutral" },
    { key: "week_high", label: "Wk high", price: 5000, role: "resistance" },
    { key: "pdl_globex", label: "PDL", price: 4900, role: "support" },
  ];
  const out = clusterShelves(levels, { center: 4950 });
  assert.deepEqual(out.shelves, []);
  assert.deepEqual(out.lines, [
    { price: 5000, label: "PDH / Wk high", role: "resistance" },
    { price: 4900, label: "PDL", role: "support" },
  ]);
});

test("the budget cuts the farthest drawings from the center and reports every cut level", () => {
  const out = clusterShelves(NOV23, { center: CENTER, maxObjects: 5 });
  assert.equal(out.shelves.length + out.lines.length, 5);
  // Distances from 7268: ONL/PDL shelf 366.5, ADR Low 340.25, S1 276.75, PP 164 — the four cuts,
  // farthest first; the shelf reports both of its members.
  assert.deepEqual(out.cut, [
    { key: "onl", label: "ONL", price: 6901.5, as: "shelf" },
    { key: "pdl_globex", label: "PDL", price: 6898, as: "shelf" },
    { key: "adr_low", label: "ADR Low", price: 6927.75, as: "line" },
    { key: "s1", label: "S1", price: 6991.25, as: "line" },
    { key: "pp", label: "PP", price: 7104, as: "line" },
  ]);
  assert.deepEqual(out.shelves.map((shelf) => shelf.label), ["PDH / ONH", "ADR High / ADR inner high"]);
  assert.deepEqual(out.lines.map((line) => line.label), ["R2", "R1", "PDC"]);
});

test("a shelf containing the center is never cut before a line farther away", () => {
  const levels: ClusterLevelInput[] = [
    { key: "a", label: "A", price: 100, role: "resistance" },
    { key: "b", label: "B", price: 98, role: "resistance" },
    { key: "c", label: "C", price: 130, role: "resistance" },
    { key: "d", label: "D", price: 70, role: "support" },
  ];
  const out = clusterShelves(levels, { center: 99, maxObjects: 2 });
  assert.deepEqual(out.shelves, [{ low: 98, high: 100, label: "A / B", constituents: ["A", "B"] }]);
  assert.deepEqual(out.lines.map((line) => line.label), ["D"]);
  assert.deepEqual(out.cut, [{ key: "c", label: "C", price: 130, as: "line" }]);
});

test("empty input draws nothing and cuts nothing", () => {
  assert.deepEqual(clusterShelves([], { center: 100 }), { shelves: [], lines: [], cut: [] });
});

// ---- document opt-in ---------------------------------------------------------------------------

const BASE_DOC = {
  symbol: "MES", timeframe: "5m", from: "2026-11-23T14:00:00Z", to: "2026-11-23T16:00:00Z",
  width: 800, height: 420, layers: { levels: [{ key: "pdh_globex" }] },
};

test("document: cluster_shelves opts in as true or with knobs, and stays off by default", () => {
  const plain = parseChartDocument(BASE_DOC);
  assert.equal(plain.ok, true);
  if (plain.ok) assert.equal(plain.value.cluster_shelves, undefined);

  const bare = parseChartDocument({ ...BASE_DOC, cluster_shelves: true });
  assert.equal(bare.ok, true);
  if (bare.ok) assert.deepEqual(bare.value.cluster_shelves, {});

  const knobs = parseChartDocument({ ...BASE_DOC, cluster_shelves: { threshold_points: 3, max_objects: 9 } });
  assert.equal(knobs.ok, true);
  if (knobs.ok) assert.deepEqual(knobs.value.cluster_shelves, { threshold_points: 3, max_objects: 9 });
});

test("document: malformed cluster_shelves is refused by name", () => {
  for (const bad of ["yes", { threshold_points: 0 }, { threshold_points: -2 }, { max_objects: 0 }, { max_objects: 2.5 }, { bogus: 1 }]) {
    const parsed = parseChartDocument({ ...BASE_DOC, cluster_shelves: bad });
    assert.equal(parsed.ok, false, JSON.stringify(bad));
    if (!parsed.ok) assert.match(parsed.error, /cluster_shelves/);
  }
});

// ---- pipeline wiring ----------------------------------------------------------------------------

const OWNER = "00000000-0000-4000-8000-00000000000a";
const REAL = new YahooFinanceProvider();
function provider(bars: Candle[]): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { return bars.map((b) => ({ ...b })); } };
}
const flatBars = (from: number, to: number, price: number): Candle[] => {
  const out: Candle[] = [];
  for (let time = from; time < to; time += 60_000) out.push({ time, open: price, high: price, low: price, close: price, volume: 1 });
  return out;
};
const payload = {
  symbol: "MES", session_date: "2026-11-23", as_of: "2026-11-23T16:00:00Z",
  computed: NOV23.map((level) => ({ key: level.key, label: level.label, value: level.price, formed_at: null, coverage: null })),
  withheld: [],
} as unknown as AgentLevelsPayload;

const PIPE_DOC = {
  symbol: "MES", timeframe: "1m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:00:00Z", width: 800, height: 420,
  layers: { levels: NOV23.map((level) => ({ key: level.key })) },
};

async function build(raw: Record<string, unknown>) {
  const bars = flatBars(Date.parse(PIPE_DOC.from), Date.parse(PIPE_DOC.to), CENTER);
  const built = await buildChart({
    raw,
    who: { userId: OWNER, tokenId: "tok", db: createFakeSupabase(OWNER) },
    loader: createCandleLoader({ provider: provider(bars), now: () => Date.parse("2026-12-01T12:00:00.000Z") }),
    lookups: { resolveLevels: async () => payload },
  });
  assert.equal(built.ok, true, built.ok ? "" : built.message);
  return built.manifest as unknown as {
    parameters: { layers: { levels?: Array<{ price: number; label: string }>; shelves?: Array<{ low: number; high: number; label: string; constituents: string[] }> } };
    levels: { clustered?: { threshold_points: number; max_objects: number; cut: Array<{ key: string; as: string }> } } | null;
  };
}

test("pipeline: with cluster_shelves the resolved levels render as shelves + lines and the manifest says so", async () => {
  const manifest = await build({ ...PIPE_DOC, cluster_shelves: true });
  assert.deepEqual(manifest.parameters.layers.shelves?.map((shelf) => shelf.label), ["PDH / ONH (hindsight)", "ADR High / ADR inner high (hindsight)", "ONL / PDL (hindsight)"]);
  assert.deepEqual(manifest.parameters.layers.levels?.map((level) => level.label), ["R2 (hindsight)", "R1 (hindsight)", "PDC (hindsight)", "PP (hindsight)", "S1 (hindsight)", "ADR Low (hindsight)"]);
  assert.deepEqual(manifest.levels?.clustered, { threshold_points: 5, max_objects: 14, cut: [] });
});

test("pipeline: budget cuts land in the manifest, named per level", async () => {
  const manifest = await build({ ...PIPE_DOC, cluster_shelves: { max_objects: 5 } });
  assert.equal((manifest.parameters.layers.shelves?.length ?? 0) + (manifest.parameters.layers.levels?.length ?? 0), 5);
  assert.deepEqual(manifest.levels?.clustered?.cut.map((cut) => [cut.key, cut.as]), [
    ["onl", "shelf"], ["pdl_globex", "shelf"], ["adr_low", "line"], ["s1", "line"], ["pp", "line"],
  ]);
});

test("pipeline: without the flag the same document draws every level as a line, as before", async () => {
  const manifest = await build({ ...PIPE_DOC });
  assert.equal(manifest.parameters.layers.shelves, undefined);
  assert.equal(manifest.parameters.layers.levels?.length, NOV23.length);
  assert.equal(manifest.levels?.clustered, undefined);
});

// ---- top-level level_keys (regression: TOP_KEYS omitted the field, so the API 422'd it) ---------

test("document: top-level level_keys parse in both entry forms and merge with layers.levels keys", () => {
  const parsed = parseChartDocument({
    ...BASE_DOC,
    level_keys: ["r1", { key: "pdh_globex", from: "2026-11-23T15:00:00Z", to: "2026-11-23T15:30:00Z" }],
  });
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);
  if (parsed.ok) {
    assert.deepEqual(parsed.value.level_keys, [
      { key: "r1" },
      { key: "pdh_globex", from: "2026-11-23T15:00:00.000Z", to: "2026-11-23T15:30:00.000Z" },
      { key: "pdh_globex" },
    ]);
  }
});

test("document: malformed top-level level_keys are refused by name", () => {
  for (const bad of ["pdh_globex", [42], [{ key: "PDH" }], [{ price: 5 }], [{ key: "pdh_globex", from: "2026-11-23T15:30:00Z", to: "2026-11-23T15:00:00Z" }]]) {
    const parsed = parseChartDocument({ ...BASE_DOC, level_keys: bad });
    assert.equal(parsed.ok, false, JSON.stringify(bad));
    if (!parsed.ok) assert.match(parsed.error, /level_keys/);
  }
});

test("pipeline: top-level level_keys + cluster_shelves renders the same shelves as the layers spelling", async () => {
  const { layers: _layers, ...rest } = PIPE_DOC;
  const manifest = await build({ ...rest, layers: {}, level_keys: NOV23.map((level) => level.key), cluster_shelves: true });
  assert.deepEqual(manifest.parameters.layers.shelves?.map((shelf) => shelf.label), ["PDH / ONH (hindsight)", "ADR High / ADR inner high (hindsight)", "ONL / PDL (hindsight)"]);
  assert.deepEqual(manifest.parameters.layers.levels?.map((level) => level.label), ["R2 (hindsight)", "R1 (hindsight)", "PDC (hindsight)", "PP (hindsight)", "S1 (hindsight)", "ADR Low (hindsight)"]);
  assert.deepEqual(manifest.levels?.clustered, { threshold_points: 5, max_objects: 14, cut: [] });
});
