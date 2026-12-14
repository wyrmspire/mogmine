// The chart pipeline behind POST /api/v1/charts/render, free of HTTP: resolve trade / Practice pass / canonical levels,
// load bars and warm-up, seal, shield, render, and report telemetry and the render manifest.
import type { AgentErrorCode } from "../agent/http.ts";
import { loadAgentCandles } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import type { RecordRef } from "../record-ref.ts";
import { canonicalSymbol } from "../trades.ts";
import type { Candle, TradeRecord } from "../trades.ts";
import { parseChartDocument } from "./document.ts";
import type { ChartDocument, ChartPositionInput, LevelsAt } from "./document.ts";
import { warmupNeed } from "./indicators.ts";
import { barsDigest, buildRenderManifest } from "./manifest.ts";
import type { ChartRenderManifest } from "./manifest.ts";
import { renderChartSvg } from "./render.ts";
import { defaultLoadAccountEnv, defaultLoadPractice, defaultLoadTrade, defaultResolveLevels, keyedLevelsFromPayload, labelAgentLevels, levelSessionDate, levelsFromPayload, loadWarmup, markCanonicalLevels, HINDSIGHT_SUFFIX } from "./resolve.ts";
import { clusterShelves, DEFAULT_CLUSTER_MAX_OBJECTS, DEFAULT_CLUSTER_THRESHOLD_POINTS } from "./cluster.ts";
import type { ChartShelfInput } from "./document.ts";
import type { ChartLookups, Lookup } from "./resolve.ts";
import { sealDocument, shieldDocument } from "./seal.ts";
import { alignTimeframe, cutBarsAtDecision, partialBarFromMinutes } from "../scenario/causal-alignment.ts";
import { buildTelemetry, emptyReport } from "./telemetry.ts";
import type { ChartTelemetry } from "./telemetry.ts";
import { DEFAULT_TRADE_CHART, frameTrade, tradeToPosition } from "./trade.ts";

export interface ChartBuildInput {
  raw: Record<string, unknown>;
  who: Lookup & { tokenId: string };
  loader: CandleLoader;
  lookups: ChartLookups;
}

export type ChartBuild =
  | { ok: true; svg: string; bars: number; telemetry: ChartTelemetry; manifest: ChartRenderManifest }
  | { ok: false; code: AgentErrorCode; message: string; retryAfterSec?: number };

const fail = (code: AgentErrorCode, message: string, retryAfterSec?: number): ChartBuild => ({ ok: false, code, message, ...(retryAfterSec ? { retryAfterSec } : {}) });

export async function buildChart(input: ChartBuildInput): Promise<ChartBuild> {
  const { who, loader, lookups } = input;
  const raw = { ...input.raw };
  const evidence: RecordRef[] = [];

  // 1. A stored trade supplies the position, and the window when the document leaves it out.
  let trade: TradeRecord | null = null;
  let tradePosition: ChartPositionInput | null = null;
  if (typeof raw.trade_id === "string") {
    trade = await (lookups.loadTrade ?? defaultLoadTrade)(raw.trade_id, who);
    if (!trade) return fail("not_found", "No trade with that trade_id in this journal.");
    evidence.push({ type: "trades", id: raw.trade_id });
    // Symbol guard: a chart of a stored trade is a chart of that instrument, never of a caller-named other one.
    if (typeof raw.symbol === "string" && canonicalSymbol(raw.symbol) !== canonicalSymbol(trade.symbol)) {
      return fail("invalid", `symbol "${raw.symbol}" does not match the stored trade's symbol "${trade.symbol}". Drop symbol to chart the trade, or drop trade_id to chart another instrument.`);
    }
    tradePosition = tradeToPosition(trade);
    const width = typeof raw.width === "number" ? raw.width : DEFAULT_TRADE_CHART.width;
    const framed = frameTrade(trade, width, raw.timeframe as ChartDocument["timeframe"] | undefined);
    raw.symbol ??= trade.symbol;
    raw.timeframe ??= framed.timeframe;
    raw.width ??= DEFAULT_TRADE_CHART.width;
    raw.height ??= DEFAULT_TRADE_CHART.height;
    if (raw.from === undefined && raw.to === undefined) { raw.from = framed.from; raw.to = framed.to; }
  }
  // 1b. Practice scope: a linked trade brings its pass with it, and an explicitly different pass is a conflict
  // (the strategy-lab rule). A trade on a Practice account with no pass at all is refused, never silently
  // rendered unsealed: without a cursor there is no honest Practice chart of it.
  if (trade) {
    const linked = trade.practice_session_id ?? null;
    if (linked) {
      if (typeof raw.practice_session_id === "string" && raw.practice_session_id !== linked) {
        return fail("invalid", "practice_session_id does not match the pass this trade belongs to.");
      }
      raw.practice_session_id ??= linked;
    } else if (typeof raw.practice_session_id !== "string" && trade.account_id) {
      const env = await (lookups.loadAccountEnv ?? defaultLoadAccountEnv)(trade.account_id, who);
      if (env === "practice") {
        return fail("invalid", "This trade is on a Practice account but is not linked to a Practice session, so the chart cannot be sealed to a cursor. Pass practice_session_id explicitly, or link the trade to its pass.");
      }
    }
  }
  const parsed = parseChartDocument(raw);
  if (!parsed.ok) return fail("invalid", parsed.error);
  let doc = parsed.value;
  if (tradePosition) doc = { ...doc, layers: { ...doc.layers, positions: [tradePosition, ...(doc.layers.positions ?? [])] } };

  // 2. Practice sealing: the window ends at the pass's cursor.
  let cursor: number | null = null;
  if (doc.practice_session_id) {
    const pass = await (lookups.loadPractice ?? defaultLoadPractice)(doc.practice_session_id, who);
    if (!pass) return fail("not_found", "No Practice session with that practice_session_id in this journal.");
    if (trade && pass.account_id != null && trade.account_id != null && pass.account_id !== trade.account_id) {
      return fail("invalid", "The trade is not on this Practice session's account.");
    }
    cursor = Date.parse(pass.cursor_time);
    if (!Number.isFinite(cursor)) return fail("invalid", "The Practice session has no usable cursor.");
    evidence.push({ type: "practice_sessions", id: doc.practice_session_id });
    const cut = sealDocument(doc, [], cursor);
    if (!cut.ok) return fail("invalid", cut.error);
    doc = cut.doc;
  }
  if (doc.layers.positions && doc.layers.positions.length > 20) return fail("invalid", "layers.positions has at most 20 entries.");

  // 3. Bars for the window, then warm-up for indicators.
  const fromMs = Date.parse(doc.from);
  const loaded = await loadAgentCandles(loader, { symbol: doc.symbol, timeframe: doc.timeframe, from: fromMs, to: Date.parse(doc.to) }, who.tokenId);
  if (!loaded.ok) return fail(loaded.code, loaded.message, loaded.retryAfterSec);
  let bars: Candle[] = loaded.value.bars;
  if (cursor !== null) {
    const sealed = sealDocument(doc, bars, cursor);
    if (!sealed.ok) return fail("invalid", sealed.error);
    bars = sealed.bars;
  }
  // 3b. Scenario causal honesty (docs/42 gap 3): decision_at cuts the chart at the decision.
  // Archived bars after it — and the completed bar containing it, whose OHLC includes later
  // minutes — never render. A stated forming bar is synthesized from the closed 1m bars
  // inside it; if those minutes are not all present the chart is refused can't-tell rather
  // than drawn from the future-tainted archived bar.
  const decisionMs = doc.decision_at ? Date.parse(doc.decision_at) : null;
  if (decisionMs !== null) {
    const align = alignTimeframe(decisionMs, doc.timeframe);
    bars = cutBarsAtDecision(bars, doc.timeframe, decisionMs).bars;
    if (doc.forming_bar_elapsed_minutes !== undefined) {
      if (align.state === "closed" || Math.abs(doc.forming_bar_elapsed_minutes - align.elapsedMinutes) > 1e-6) {
        return fail("invalid", align.state === "closed"
          ? `decision_at is on a ${doc.timeframe} bar boundary, so there is no forming bar; drop forming_bar_elapsed_minutes.`
          : `forming_bar_elapsed_minutes must equal the decision's offset inside its ${doc.timeframe} bar (${align.elapsedMinutes}).`);
      }
      const minutes = await loadAgentCandles(loader, { symbol: doc.symbol, timeframe: "1m", from: Date.parse(align.barStart), to: decisionMs }, who.tokenId);
      if (!minutes.ok) return fail(minutes.code, minutes.message, minutes.retryAfterSec);
      const partial = partialBarFromMinutes(minutes.value.bars, doc.timeframe, decisionMs, doc.symbol);
      if (!partial.ok) return fail("invalid", `Forming bar can't be told: ${partial.reason}. Drop forming_bar_elapsed_minutes for a closed-bars-only card.`);
      bars = [...bars, partial.bar];
    }
  }
  if (bars.length === 0) return fail("not_found", "No archived bars in that window. Pick a window with regular trading time.");
  const warm = await loadWarmup(loader, doc, fromMs, warmupNeed(doc.layers), who.tokenId);
  const warmup = warm.bars.filter((b) => cursor === null || b.time < cursor);

  // 4. Levels: canonical keys resolve at the trade's entry by default, so a decision is never explained with
  // later structure; chart-end resolution is hindsight and is labelled as such. With no trade, "entry" means
  // the start of the window. Agent prices are marked as such.
  const levelsMode: LevelsAt = doc.levels_at ?? (trade ? "entry" : "chart_end");
  // Levels never resolve after the decision either: chart_end on a scenario card means decision time.
  const chartEndAsOf = Math.min(Date.parse(doc.to), cursor ?? Infinity, decisionMs ?? Infinity);
  const asOf = levelsMode === "entry" ? Math.min(trade ? Date.parse(trade.entry_time) : Date.parse(doc.from), chartEndAsOf) : chartEndAsOf;
  let levels = labelAgentLevels(doc.layers.levels ?? []);
  let shelves: ChartShelfInput[] = doc.layers.shelves ?? [];
  let levelsInfo: ChartRenderManifest["levels"] = null;
  if (doc.level_keys?.length) {
    const payload = await (lookups.resolveLevels ?? defaultResolveLevels)({ symbol: doc.symbol, sessionDate: levelSessionDate(asOf), asOfIso: new Date(asOf).toISOString() }, { ...who, loader, settlementSource: lookups.settlementSource });
    if (!payload) return fail("unavailable", "Canonical levels could not be computed for this time. Try again, or pass explicit price levels.");
    const reference = levelsMode === "entry" ? (trade ? trade.entry_price : bars[0].close) : bars.at(-1)!.close;
    if (doc.cluster_shelves) {
      // Wave 25 F2 (opt-in): the resolved canonical levels are clustered into shelves + lines
      // around the same reference their roles were read against. Agent-supplied price levels
      // and shelves pass through unclustered, exactly as without the flag.
      const keyed = keyedLevelsFromPayload(doc.level_keys, payload, reference);
      if (!keyed.ok) return fail("invalid", keyed.error);
      const clustered = clusterShelves(keyed.levels, {
        center: reference,
        thresholdPoints: doc.cluster_shelves.threshold_points,
        maxObjects: doc.cluster_shelves.max_objects,
      });
      levels = [...markCanonicalLevels(clustered.lines, levelsMode === "chart_end"), ...levels];
      // A shelf is a canonical drawing too: chart-end resolution marks its label as hindsight,
      // exactly as markCanonicalLevels marks the lines (constituents keep their clean names).
      const clusteredShelves = levelsMode === "chart_end"
        ? clustered.shelves.map((shelf) => ({ ...shelf, label: `${shelf.label}${HINDSIGHT_SUFFIX}` }))
        : clustered.shelves;
      shelves = [...shelves, ...clusteredShelves];
      levelsInfo = {
        mode: levelsMode, as_of: new Date(asOf).toISOString(),
        clustered: {
          threshold_points: doc.cluster_shelves.threshold_points ?? DEFAULT_CLUSTER_THRESHOLD_POINTS,
          max_objects: doc.cluster_shelves.max_objects ?? DEFAULT_CLUSTER_MAX_OBJECTS,
          cut: clustered.cut,
        },
      };
    } else {
      const resolved = levelsFromPayload(doc.level_keys, payload, reference);
      if (!resolved.ok) return fail("invalid", resolved.error);
      levels = [...markCanonicalLevels(resolved.levels, levelsMode === "chart_end"), ...levels];
      levelsInfo = { mode: levelsMode, as_of: new Date(asOf).toISOString() };
    }
  }
  doc = { ...doc, levels_at: levelsMode, layers: { ...doc.layers, ...(levels.length ? { levels } : {}), ...(shelves.length ? { shelves } : {}) } };
  doc = shieldDocument(doc);

  // 5. Render, then describe the render.
  const report = emptyReport();
  const svg = renderChartSvg(doc, bars, { warmup, report });
  const manifest = buildRenderManifest({
    doc, bars, provider: loaded.value.provider,
    warmup: {
      bars: warmup.length, complete: warm.complete,
      from: warmup.length ? new Date(warmup[0].time).toISOString() : null,
      to: warmup.length ? new Date(warmup[warmup.length - 1].time).toISOString() : null,
      seed_anchor: warm.seedAnchor !== null ? new Date(warm.seedAnchor).toISOString() : null,
      provider: loaded.value.provider, digest: barsDigest(warmup),
    },
    levels: levelsInfo,
    ...(report.openingRange ? { indicators: { opening_range: report.openingRange } } : {}),
    evidenceRefs: evidence, sealed: cursor !== null && doc.practice_session_id ? { practice_session_id: doc.practice_session_id, cursor } : null,
    usedLevels: Boolean(doc.level_keys?.length),
  });
  return { ok: true, svg, bars: bars.length, telemetry: buildTelemetry(report), manifest };
}
