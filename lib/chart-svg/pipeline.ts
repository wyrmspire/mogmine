// The chart pipeline behind POST /api/v1/charts/render, free of HTTP: resolve trade / Practice pass / canonical levels,
// load bars and warm-up, seal, shield, render, and report telemetry and the render manifest.
import type { AgentErrorCode } from "../agent/http.ts";
import { loadAgentCandles } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import type { RecordRef } from "../record-ref.ts";
import type { Candle } from "../trades.ts";
import { parseChartDocument } from "./document.ts";
import type { ChartDocument, ChartPositionInput } from "./document.ts";
import { warmupNeed } from "./indicators.ts";
import { buildRenderManifest } from "./manifest.ts";
import type { ChartRenderManifest } from "./manifest.ts";
import { renderChartSvg } from "./render.ts";
import { defaultLoadPractice, defaultLoadTrade, defaultResolveLevels, labelAgentLevels, levelSessionDate, levelsFromPayload, loadWarmup } from "./resolve.ts";
import type { ChartLookups, Lookup } from "./resolve.ts";
import { sealDocument, shieldDocument } from "./seal.ts";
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
  let tradePosition: ChartPositionInput | null = null;
  if (typeof raw.trade_id === "string") {
    const trade = await (lookups.loadTrade ?? defaultLoadTrade)(raw.trade_id, who);
    if (!trade) return fail("not_found", "No trade with that trade_id in this journal.");
    evidence.push({ type: "trades", id: raw.trade_id });
    tradePosition = tradeToPosition(trade);
    const width = typeof raw.width === "number" ? raw.width : DEFAULT_TRADE_CHART.width;
    const framed = frameTrade(trade, width, raw.timeframe as ChartDocument["timeframe"] | undefined);
    raw.symbol ??= trade.symbol;
    raw.timeframe ??= framed.timeframe;
    raw.width ??= DEFAULT_TRADE_CHART.width;
    raw.height ??= DEFAULT_TRADE_CHART.height;
    if (raw.from === undefined && raw.to === undefined) { raw.from = framed.from; raw.to = framed.to; }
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
  if (bars.length === 0) return fail("not_found", "No archived bars in that window. Pick a window with regular trading time.");
  const warm = await loadWarmup(loader, doc, fromMs, warmupNeed(doc.layers), who.tokenId);
  const warmup = warm.bars.filter((b) => cursor === null || b.time < cursor);

  // 4. Levels: canonical keys at the chart's time, agent prices marked as such.
  const asOf = cursor !== null ? Math.min(cursor, Date.parse(doc.to)) : Date.parse(doc.to);
  let levels = labelAgentLevels(doc.layers.levels ?? []);
  if (doc.level_keys?.length) {
    const payload = await (lookups.resolveLevels ?? defaultResolveLevels)({ symbol: doc.symbol, sessionDate: levelSessionDate(asOf), asOfIso: new Date(asOf).toISOString() }, { ...who, loader });
    if (!payload) return fail("unavailable", "Canonical levels could not be computed for this time. Try again, or pass explicit price levels.");
    const resolved = levelsFromPayload(doc.level_keys, payload, bars.at(-1)!.close);
    if (!resolved.ok) return fail("invalid", resolved.error);
    levels = [...resolved.levels.map((l) => ({ ...l, truth: "verified" as const })), ...levels];
  }
  doc = { ...doc, layers: { ...doc.layers, ...(levels.length ? { levels } : {}) } };
  doc = shieldDocument(doc);

  // 5. Render, then describe the render.
  const report = emptyReport();
  const svg = renderChartSvg(doc, bars, { warmup, report });
  const manifest = buildRenderManifest({
    doc, bars, provider: loaded.value.provider, warmup: { bars: warmup.length, complete: warm.complete },
    evidenceRefs: evidence, sealed: cursor !== null && doc.practice_session_id ? { practice_session_id: doc.practice_session_id, cursor } : null,
    usedLevels: Boolean(doc.level_keys?.length),
  });
  return { ok: true, svg, bars: bars.length, telemetry: buildTelemetry(report), manifest };
}
