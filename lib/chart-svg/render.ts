// RM-X4: deterministic SVG renderer for a chart document. `renderChartSvg(doc, candles)` is pure: the same input gives
// byte-identical output (fixed number format, no clock, no random ids). Prices and times come from archived `candles`;
// the price scale also covers position marks and (within LEVEL_STRETCH_CAP) in-document levels and shelves.
import { hasRealVolume } from "../volume.ts";
import { TIMEFRAME_MINUTES, type Candle } from "../trades.ts";
import { formatPrice } from "../format.ts";
import type { LevelRole } from "../chart-levels.ts";
import type { ChartDocument } from "./document.ts";
import { annotationsLayer, indicatorLayers, levelsLayer, positionLabelRects, positionZoneRects, positionZonesLayer, positionsLayer, shelvesLayer } from "./layers.ts";
import type { LayerCtx, ZoneRect } from "./layers.ts";
import { barIndexAt, candleBodyWidth, ctParts, esc, fx, linePath, niceStep } from "./geometry.ts";
import { computeIndicators } from "./indicators.ts";
import { QQE_MOMO_DEFAULT_SETTINGS } from "../qqe-momo.ts";
import { emptyReport } from "./telemetry.ts";
import type { RenderReport } from "./telemetry.ts";
import { sessionMarks } from "./session-marks.ts";
import { themeFor } from "./theme.ts";

const GUTTER = 64;
const PAD_LEFT = 8;

/** W15-A: how far the price domain may stretch toward an in-document level or shelf edge, as a share of
 * the base (bars + position) range, per side. Beyond it the level keeps its off-scale badge. */
const LEVEL_STRETCH_CAP = 0.6;

/** Candles drawn as filled bodies with no outline stroke (the owner's grammar, 2026-12-05:
 * "don't need borders" — the candles'); wicks take the body colour. */
function candlesLayer(bars: readonly Candle[], xs: readonly number[], step: number, y: (p: number) => number, t: ReturnType<typeof themeFor>, formingElapsed?: number): string {
  const bodyW = candleBodyWidth(step);
  const up: string[] = [];
  const down: string[] = [];
  bars.forEach((b, i) => {
    const isUp = b.close >= b.open;
    const color = isUp ? t.up : t.down;
    const yO = y(b.open);
    const yC = y(b.close);
    const top = Math.min(yO, yC);
    const h = Math.max(1, Math.abs(yO - yC));
    const forming = formingElapsed !== undefined && i === bars.length - 1;
    const wick = `<line x1="${fx(xs[i])}" y1="${fx(y(b.high))}" x2="${fx(xs[i])}" y2="${fx(y(b.low))}" stroke="${color}" stroke-width="${bodyW >= 3 ? 1.25 : 1}"${forming ? ` stroke-dasharray="2 2"` : ""}/>`;
    // Forming bar (docs/42): hollow dashed body — visibly not a closed bar, direction colour kept.
    const body = forming
      ? `<rect class="forming-bar" data-elapsed-minutes="${formingElapsed}" x="${fx(xs[i] - bodyW / 2)}" y="${fx(top)}" width="${fx(bodyW)}" height="${fx(h)}" fill="none" stroke="${color}" stroke-width="1.25" stroke-dasharray="3 2"/>`
      : `<rect x="${fx(xs[i] - bodyW / 2)}" y="${fx(top)}" width="${fx(bodyW)}" height="${fx(h)}" fill="${color}"/>`;
    (isUp ? up : down).push(wick + body);
  });
  return `<g class="candles"><g class="up">${up.join("")}</g><g class="down">${down.join("")}</g></g>`;
}

export interface RenderOptions {
  /** Archived bars before the window, used only to seed VWAP and EMA. Never drawn. */
  warmup?: readonly Candle[];
  /** Filled with layout measurements while rendering. */
  report?: RenderReport;
  /** Empty bar slots after the last bar: room to place a trade on a chart that ends at "now" (docs/42). */
  futureSlots?: number;
  /** Extra prices the scale must cover without drawing them, for example drag handles drawn by an overlay. */
  scalePrices?: readonly number[];
  /** How far a level may stretch the scale, as a share of the candles' range. 0 keeps the candles full size: a level past the edge becomes an arrow or edge badge. */
  levelStretch?: number;
  /** Short header (symbol, timeframe, forming bar) for phone-width charts. */
  compactHeader?: boolean;
  /** Require full session history from Globex open before drawing VWAP; otherwise surface cant-tell. */
  requireFullSessionVwap?: boolean;
  /** Optional 1m source bars for exact timeframe-invariant VWAP projection. */
  source1m?: readonly Candle[];
  /** "sqrt" keeps quiet bars visible beside a loud open; the pane's scale label then carries a √. */
  /** Volume bar heights: "sqrt" (default) compresses the opening spike so
   * pre-open and regular-hours bars are both readable; "linear" is opt-in. */
  volumeScale?: "linear" | "sqrt";
  /** Level roles that get a price tag; the rest keep line and name. Absent: all of them. */
  pillRoles?: readonly LevelRole[];
}

/** Render one chart. `candles` must be sorted archived bars inside the document window. */
export function renderChartSvg(doc: ChartDocument, candles: readonly Candle[], options: RenderOptions = {}): string {
  const report = options.report ?? emptyReport();
  const t = themeFor(doc.theme);
  const { width: W, height: H, layers } = doc;
  const bars = [...candles].sort((a, b) => a.time - b.time);
  const symbol = doc.symbol;
  if (layers.volume && layers.volume !== "overlay" && layers.volume !== "pane") throw new Error('layers.volume must be "overlay", "pane" or false.');
  const volumeMode = layers.volume && hasRealVolume(bars) ? layers.volume : false;
  const showCandles = layers.candles !== false;
  // Scale-setting marks: position prices (entry, stop, target, exit and the trade grammar). Annotations are
  // NOT marks: a far one must not compress the price action — it draws as an edge marker instead (layers.ts).
  // Levels and shelf spans are not marks either, but they stretch the domain within a cap — see below.
  const marks = [...(options.scalePrices ?? []), ...(layers.positions ?? []).flatMap((p) => [p.entry, p.stop, p.target, p.exit,
    ...(p.stop_moves ?? []).map((m) => m.price), ...(p.partial_exits ?? []).map((m) => m.price)])]
    .filter((v): v is number => typeof v === "number");

  // No legend (settled indicator standard, Chris 2026-12-25: "i dont need a legend. The lines are
  // the legend."): the header is the title row plus one subtitle row, nothing else.
  const top = doc.title ? 40 : 26;
  const bottomAxis = 22;
  const left = PAD_LEFT;
  const right = W - GUTTER;
  const plotH = Math.max(40, H - top - bottomAxis);
  const volPaneH = volumeMode === "pane" ? Math.round(plotH * 0.2) : 0;
  const qqePaneH = layers.qqe ? Math.round(plotH * 0.18) : 0;
  const paneH = volPaneH + qqePaneH + (volPaneH && qqePaneH ? 6 : 0);
  const priceBottom = top + plotH - (paneH ? paneH + 6 : 0);
  const overlayH = volumeMode === "overlay" ? (priceBottom - top) * 0.18 : 0;
  // Volume overlay draws behind the candles in the bottom band of the main plot (settled standard);
  // it must not reserve a separate strip below the price scale.
  const candleBottom = priceBottom;

  const n = bars.length;
  const step = (right - left) / Math.max(1, n + Math.max(0, options.futureSlots ?? 0));
  const xs = bars.map((_, i) => left + (i + 0.5) * step);
  const lows = [...bars.map((b) => b.low), ...marks];
  const highs = [...bars.map((b) => b.high), ...marks];
  let lo = lows.length ? Math.min(...lows) : 0;
  let hi = highs.length ? Math.max(...highs) : 1;
  if (hi - lo < 0.5) { lo -= 0.5; hi += 0.5; }
  // W15-A: the domain stretches toward in-document levels (explicit and resolved canonical alike — both
  // land in layers.levels) and shelf spans, so they draw as lines/bands instead of off-scale badges: the
  // owner's TradingView habit, where the view includes the levels drawn on it. The stretch is capped per
  // side at LEVEL_STRETCH_CAP of the base range, and every candidate is measured against the BASE bounds,
  // never against an already-stretched edge, so levels cannot chain the domain away; a level or shelf
  // edge farther than the cap keeps its badge / clamped rendering, exactly as before.
  const baseLo = lo;
  const baseHi = hi;
  const reach = (baseHi - baseLo) * (options.levelStretch ?? LEVEL_STRETCH_CAP);
  // A time-boxed drawing (Wave 25 F1) whose extent misses the window draws nothing, so it must not
  // stretch the domain toward itself either.
  const winFrom = Date.parse(doc.from);
  const winTo = Date.parse(doc.to);
  const inWindow = (from?: string, to?: string) => (from === undefined || Date.parse(from) < winTo) && (to === undefined || Date.parse(to) > winFrom);
  for (const l of layers.levels ?? []) {
    if (!inWindow(l.from, l.to)) continue;
    if (l.price > baseHi && l.price - baseHi <= reach) hi = Math.max(hi, l.price);
    else if (l.price < baseLo && baseLo - l.price <= reach) lo = Math.min(lo, l.price);
  }
  for (const s of layers.shelves ?? []) {
    if (!inWindow(s.from, s.to)) continue;
    // A shelf stretches a side only when its far edge on that side is within reach, so the whole span
    // lands in the domain; a farther shelf is not stretched to, not even to its near edge.
    if (s.high > baseHi && s.high - baseHi <= reach) hi = Math.max(hi, s.high);
    if (s.low < baseLo && baseLo - s.low <= reach) lo = Math.min(lo, s.low);
  }
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;
  report.bars = n;
  report.pxPerCandle = step;
  report.coreLow = bars.length ? Math.min(...bars.map((b) => b.low)) : 0;
  report.coreHigh = bars.length ? Math.max(...bars.map((b) => b.high)) : 0;
  report.scaleLow = lo;
  report.scaleHigh = hi;
  report.plot = { left, right, top, bottom: candleBottom, firstX: left + step / 2, step, lastBarX: n ? xs[n - 1] + step / 2 : left };
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * (candleBottom - top);
  const xAt = (ms: number) => {
    const i = barIndexAt(bars, ms);
    return i < 0 ? left : xs[Math.min(i, n - 1)];
  };
  // W18: the position layer's truth-label boxes are fixed obstacles for every lower-priority
  // layer — level names resolve against them, and annotation plates against them plus the
  // level labels' placed boxes (levels.labelRects, known once the levels pass has run).
  const posLabelRects = positionLabelRects(xAt, y, right, layers.positions ?? [], symbol);
  const ctx: LayerCtx = {
    t, symbol, left, right, top, bottom: priceBottom, gutter: GUTTER, y, xAt, winFrom, winTo,
    obstacles: posLabelRects,
    pillRoles: options.pillRoles,
    scale: { low: lo, high: hi },
    // Annotation collision inputs: the rectangles the position zones will occupy, and each bar's wick span.
    zones: positionZoneRects(xAt, y, right, layers.positions ?? []),
    bars: [...(options.warmup ?? []), ...bars], timeframe: doc.timeframe,
    barSpanAt: showCandles
      ? (ms) => {
        const i = barIndexAt(bars, ms);
        if (i < 0 || i >= n) return null;
        return { x0: xs[i] - step / 2, x1: xs[i] + step / 2, yTop: y(bars[i].high), yBot: y(bars[i].low) };
      }
      : undefined,
  };

  const body: string[] = [];
  // Grid and price axis come after the levels pass (they avoid the level pills), so build levels first.
  const levels = layers.levels?.length ? levelsLayer(ctx, layers.levels) : { linesSvg: "", svg: "", pillYs: [] as number[], displaced: 0, offScale: [], dropped: [], labelRects: [], badgeCandidates: [], settlement: null };
  report.collisions += levels.displaced;
  report.offScale.push(...levels.offScale);
  report.dropped.push(...levels.dropped);
  // Shelves: bands paint in the wash pass below; a shelf wholly outside the domain badges in the
  // marks pass (the merged badge stack below).
  const shelves: ReturnType<typeof shelvesLayer> = layers.shelves?.length ? shelvesLayer(ctx, layers.shelves) : { washSvg: "", badgeCandidates: [], offScale: [], dropped: [] };
  report.offScale.push(...shelves.offScale);
  report.dropped.push(...shelves.dropped);
  // Off-scale badges: level and shelf candidates share ONE stack per side, ordered by distance
  // from the domain edge (nearest first; a shelf measures from its nearer edge) under the
  // 3-per-side cap — distance decides, not class, so a near shelf outranks a far level and the
  // farthest drawing on a crowded side is the one that drops, by name, in the telemetry.
  const badgeRects: ZoneRect[] = [];
  const badgeSvgs: string[] = [];
  for (const dir of ["above", "below"] as const) {
    [...levels.badgeCandidates, ...shelves.badgeCandidates]
      .filter((b) => b.direction === dir)
      .sort((a, b) => a.distance - b.distance)
      .forEach((b, i) => {
        if (i >= 3) { report.dropped.push({ label: b.label, reason: "badge_cap" }); return; }
        const drawn = b.draw(i);
        badgeSvgs.push(drawn.svg);
        badgeRects.push(drawn.rect);
      });
  }
  // Where the settlement arrow stands: just outside the price scale, clear of price tags stacked past its edge.
  const arrowY = !levels.settlement ? null : levels.settlement.direction === "above"
    ? Math.min(top, ...levels.pillYs.map((py) => py - 7)) - 11
    : Math.max(candleBottom, ...levels.pillYs.map((py) => py + 7)) + 3;
  const step$ = niceStep(hi - lo, Math.max(3, Math.floor((candleBottom - top) / 56)));
  const grid: string[] = [];
  for (let p = Math.ceil(lo / step$) * step$; p <= hi; p += step$) {
    const yy = y(p);
    if (yy < top || yy > candleBottom) continue;
    grid.push(`<line x1="${fx(left)}" y1="${fx(yy)}" x2="${fx(right)}" y2="${fx(yy)}" stroke="${t.gridColor}" stroke-opacity="${t.gridOpacity}"/>`);
    if (!levels.pillYs.some((py) => Math.abs(py - yy) < 10)) {
      grid.push(`<text x="${fx(right + 8)}" y="${fx(yy + 3.5)}" font-size="10" font-family="${t.mono}" fill="${t.muted}">${esc(formatPrice(p, symbol))}</text>`);
    } else report.dropped.push({ label: formatPrice(p, symbol), reason: "under_level_pill" });
  }
  body.push(`<g class="grid">${grid.join("")}</g>`);

  // Time axis: the date where the CT day changes and the session marks first, then every Nth bar (>= 76 px apart)
  // wherever a label still fits. A faint separator stands where the day changes.
  const every = Math.max(1, Math.ceil(76 / step));
  const axis: string[] = [];
  const placed: Array<{ l: number; r: number; mark: boolean }> = [];
  const axisLabel = (x: number, text: string, word = "") => {
    const width = text.length * 6.2 + (word ? word.length * 6.2 + 5 : 0); // 10px monospace
    let x0 = Math.max(left, Math.min(x - width / 2, word ? right - width : Infinity));
    const hits = () => placed.filter((p) => x0 < p.r + 10 && x0 + width + 10 > p.l);
    // A named mark beside the date label steps right of it, up to 40 px from its line, instead of losing its name.
    if (word && hits().length) x0 = Math.max(...hits().map((p) => p.r)) + 10;
    const hit = hits();
    if (hit.length || (word ? x0 + width > right || x0 > x + 40 : x0 + width >= right)) {
      // A plain tick giving way to a named one loses nothing, so it is not reported as a dropped drawing.
      if (!word && !hit.some((p) => p.mark)) report.dropped.push({ label: text, reason: "overlap" });
      // No room on the axis for a named mark: its word goes to the top of its line, so no mark is left unnamed.
      // Off-scale level names stand in the same corner, so it goes under any it would print over.
      if (word) {
        const over = badgeRects.filter((b) => b.yTop < top + plotH / 2 && b.x0 < x + 3 + word.length * 5 && b.x1 > x);
        axis.push(`<text class="session-mark-word" x="${fx(x + 3)}" y="${fx(Math.max(top, ...over.map((b) => b.yBot)) + 8)}" font-size="8" fill="${t.muted}">${word}</text>`);
      }
      return;
    }
    placed.push({ l: x0, r: x0 + width, mark: word !== "" });
    const centred = Math.abs(x0 + width / 2 - x) < 0.01;
    axis.push(`<text x="${fx(centred ? x : x0)}" y="${fx(top + plotH + 15)}" text-anchor="${centred ? "middle" : "start"}" font-size="10" font-family="${t.mono}" fill="${t.muted}">${esc(text)}${word ? `<tspan dx="5" fill="${t.text}">${word}</tspan>` : ""}</text>`);
  };
  const sessionMarks$ = layers.standard === false || layers.session_marks === false ? [] : sessionMarks(symbol, bars, xs, step, TIMEFRAME_MINUTES[doc.timeframe] * 60_000);
  const days = bars.map((b) => ctParts(b.time));
  const newDay = days.map((p, i) => i === 0 || p.day !== days[i - 1].day);
  days.forEach((p, i) => {
    if (!newDay[i]) return;
    if (i > 0) axis.push(`<line x1="${fx(xs[i] - step / 2)}" y1="${fx(top)}" x2="${fx(xs[i] - step / 2)}" y2="${fx(top + plotH)}" stroke="${t.gridColor}" stroke-opacity="${t.gridOpacity * 1.6}" stroke-dasharray="2 4"/>`);
    axisLabel(xs[i], `${p.md} ${p.hm}`, sessionMarks$.find((m) => m.time === bars[i].time)?.word);
  });
  for (const m of sessionMarks$) {
    axis.push(`<line class="session-mark" data-mark="${m.word}" x1="${fx(m.x)}" y1="${fx(top)}" x2="${fx(m.x)}" y2="${fx(top + plotH)}" stroke="${t.muted}" stroke-opacity="0.24"/>`);
    if (!bars.some((b, i) => newDay[i] && b.time === m.time)) axisLabel(m.x, m.hm, m.word);
  }
  days.forEach((p, i) => { if (i % every === 0 && !newDay[i]) axisLabel(xs[i], p.hm); });
  body.push(`<g class="time-axis">${axis.join("")}</g>`);

  if (volumeMode) {
    const maxV = Math.max(...bars.map((b) => b.volume));
    const baseY = priceBottom;
    const volPaneTop = priceBottom + 6 + (qqePaneH ? qqePaneH + 6 : 0);
    const hMax = volumeMode === "pane" ? volPaneH : overlayH;
    const bw = candleBodyWidth(step);
    const rects = bars.map((b, i) => {
      const share = b.volume / maxV;
      const h = Math.max(1, ((options.volumeScale ?? "sqrt") === "sqrt" ? Math.sqrt(share) : share) * hMax);
      const forming = doc.forming_bar_elapsed_minutes !== undefined && i === bars.length - 1;
      return forming
        ? `<rect class="forming-volume" x="${fx(xs[i] - bw / 2)}" y="${fx(baseY + (volumeMode === "pane" ? volPaneTop - priceBottom + volPaneH : 0) - h)}" width="${fx(bw)}" height="${fx(h)}" fill="none" stroke="${b.close >= b.open ? t.up : t.down}" stroke-dasharray="3 2"/>`
        : `<rect x="${fx(xs[i] - bw / 2)}" y="${fx(baseY + (volumeMode === "pane" ? volPaneTop - priceBottom + volPaneH : 0) - h)}" width="${fx(bw)}" height="${fx(h)}" fill="${b.close >= b.open ? t.up : t.down}" fill-opacity="0.38"/>`;
    });
    if (volumeMode === "pane") {
      body.push(`<line x1="${fx(left)}" y1="${fx(volPaneTop - 3)}" x2="${fx(right)}" y2="${fx(volPaneTop - 3)}" stroke="${t.gridColor}" stroke-opacity="${t.gridOpacity * 1.5}"/>`);
      // Scale: the tallest bar's volume, top right of the pane.
      body.push(`<text x="${fx(right + 8)}" y="${fx(levels.settlement?.direction === "below" && !qqePaneH ? Math.max(volPaneTop + 10, arrowY! + 18) : volPaneTop + 10)}" font-size="10" font-family="${t.mono}" fill="${t.muted}">${esc(formatVolume(maxV))}${(options.volumeScale ?? "sqrt") === "sqrt" ? " √" : ""}</text>`);
    }
    body.push(`<g class="volume" clip-path="url(#mm-all)">${rects.join("")}</g>`);
  }
  const clipped: string[] = [];
  // Paint order (the owner's grammar, 2026-12-05: "the candles should be on top"): the zone
  // washes first — shelves, the indicator zones, the position zone fills — then the indicator
  // lines and the level rays, and the candles above all of it. The marks (level names and
  // pills, position lines and labels, annotations) paint after the plot group, below.
  if (shelves.washSvg) clipped.push(shelves.washSvg);
  const indicators = indicatorLayers(ctx, layers, layers.levels ?? []);
  clipped.push(indicators.svg);
  if (indicators.openingRange) report.openingRange = indicators.openingRange;
  if (layers.positions?.length) clipped.push(positionZonesLayer(ctx, layers.positions));
  if (levels.linesSvg) clipped.push(levels.linesSvg);
  const cantTell: string[] = [];
  const warm = [...(options.warmup ?? [])].sort((a, b) => a.time - b.time);
  const series = computeIndicators(warm, bars, layers, hasRealVolume(bars), doc.timeframe, {
    requireFullSessionVwap: options.requireFullSessionVwap,
    source1m: options.source1m,
  });
  // Session VWAP is three solid lines: the middle and one band each side (indicator standard).
  if (layers.vwap_bands && series.vwapBands) {
    for (const [key, opacity] of [["upper1", "0.6"], ["lower1", "0.6"]] as const) {
      clipped.push(`<path class="vwap-band" d="${linePath(xs, series.vwapBands.map((point) => point?.[key] ?? null), y)}" fill="none" stroke="${t.vwap}" stroke-width="0.75" stroke-opacity="${opacity}"/>`);
    }
  }
  if (series.vwap) {
    const vwapCantTell = options.requireFullSessionVwap && series.vwapCoverage?.status === "cant-tell";
    if (!vwapCantTell) {
      clipped.push(`<path class="vwap" d="${linePath(xs, series.vwap, y)}" fill="none" stroke="${t.vwap}" stroke-width="1.5" stroke-linejoin="round"/>`);
    }
    if (vwapCantTell) cantTell.push("VWAP (cant-tell)");
  }
  (layers.ema ?? []).forEach((period, k) => {
    const color = t.ema[k % t.ema.length];
    const dash = ["", "5 3", "2 2", "8 3 2 3", "1 3", "10 4"][k % 6];
    clipped.push(`<path class="ema" d="${linePath(xs, series.ema[k].values, y)}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`);
    const cov = series.emaCoverage[k];
    const emaCantTell = options.requireFullSessionVwap && cov?.status === "cant-tell";
    if (emaCantTell) cantTell.push(`EMA ${period} (cant-tell ${cov.barsAvailable}/${cov.barsRequired})`);
  });
  if (showCandles && n) clipped.push(candlesLayer(bars, xs, step, y, t, doc.forming_bar_elapsed_minutes));
  // This is the only crop: a second one nested inside it crashes the PNG rasterizer when a line (a weekly
  // VWAP or a long EMA after a big move) runs far off the picture.
  body.push(`<g class="plot" clip-path="url(#mm-plot)">${clipped.join("")}</g>`);
  if (layers.qqe && qqePaneH > 0) {
    // QQE/MomoTV pane (Session 3 candidate): fixed 0-100 oscillator scale under the price plot,
    // hairline dashed bands at the script's 33/50/67, smoothed RSI in sky, the trailing band in
    // amber. Values come from the unified engine (series.qqe); when the warm-up history is too
    // short the pane says cant-tell instead of drawing a partial line. No TradingView parity claim.
    const qqeTop = priceBottom + 6;
    const qqeY = (v: number) => qqeTop + ((100 - Math.min(100, Math.max(0, v))) / 100) * qqePaneH;
    const qqeParts: string[] = [];
    qqeParts.push(`<line x1="${fx(left)}" y1="${fx(priceBottom + 3)}" x2="${fx(right)}" y2="${fx(priceBottom + 3)}" stroke="${t.gridColor}" stroke-opacity="${t.gridOpacity * 1.5}"/>`);
    for (const band of [QQE_MOMO_DEFAULT_SETTINGS.oversoldBand, QQE_MOMO_DEFAULT_SETTINGS.midBand, QQE_MOMO_DEFAULT_SETTINGS.overboughtBand]) {
      qqeParts.push(`<line x1="${fx(left)}" y1="${fx(qqeY(band))}" x2="${fx(right)}" y2="${fx(qqeY(band))}" stroke="${t.gridColor}" stroke-opacity="${t.gridOpacity * 2}" stroke-dasharray="2 3"/>`);
      // The arrow keeps its place; the band under it keeps its line and gives up its number.
      if (levels.settlement?.direction === "below" && qqeY(band) + 4 > arrowY! && qqeY(band) - 4 < arrowY! + 9) { report.dropped.push({ label: String(band), reason: "overlap" }); continue; }
      qqeParts.push(`<text x="${fx(right + 8)}" y="${fx(qqeY(band) + 3)}" font-size="8" font-family="${t.mono}" fill="${t.muted}">${band}</text>`);
    }
    const points = series.qqe ?? [];
    const hasPoint = points.some((p) => p !== null);
    if (hasPoint) {
      qqeParts.push(`<path class="qqe-trail" d="${linePath(xs, points.map((p) => p?.fastAtrRsiTl ?? null), qqeY)}" fill="none" stroke="${t.shelf}" stroke-width="1.25" stroke-linejoin="round"/>`);
      qqeParts.push(`<path class="qqe-rsi" d="${linePath(xs, points.map((p) => p?.rsiMa ?? null), qqeY)}" fill="none" stroke="${t.ema[2 % t.ema.length]}" stroke-width="1.25" stroke-linejoin="round"/>`);
    } else {
      qqeParts.push(`<text x="${fx(left + 2)}" y="${fx(qqeTop + qqePaneH / 2 + 3)}" font-size="8" fill="${t.muted}">QQE cant-tell: needs ${series.qqeCoverage?.barsRequired ?? 102} bars of history</text>`);
    }
    qqeParts.push(`<text x="${fx(left + 2)}" y="${fx(qqeTop + 9)}" font-size="8" fill="${t.muted}">QQE</text>`);
    body.push(`<g class="qqe-pane">${qqeParts.join("")}</g>`);
  }
  if (doc.decision_at) {
    // Exact x inside the containing bar (elapsed fraction of its slot), not the bar center:
    // at phone width the center sat minutes away from the stated decision. Label at the pane
    // bottom — at the top it hid behind level pills (docs/42 gap 5 render→look).
    const decisionMs = Date.parse(doc.decision_at);
    const i = barIndexAt(bars, decisionMs);
    const dx = i < 0 ? left : xs[i] - step / 2 + Math.min(1, Math.max(0, (decisionMs - bars[i].time) / (TIMEFRAME_MINUTES[doc.timeframe] * 60_000))) * step;
    body.push(`<g class="decision-marker" data-decision-at="${esc(doc.decision_at)}"><line x1="${fx(dx)}" y1="${fx(top)}" x2="${fx(dx)}" y2="${fx(priceBottom)}" stroke="${t.muted}" stroke-width="1" stroke-dasharray="4 3" stroke-opacity="0.8"/><text x="${fx(dx - 4)}" y="${fx(priceBottom - 4)}" text-anchor="end" font-size="8" fill="${t.muted}">decision</text></g>`);
  }
  body.push(levels.svg);
  if (levels.settlement && arrowY !== null) {
    // Settlement off the scale: a small arrow and its price just outside the top or bottom of the price scale, in
    // settlement's own colour. Hollow when only PDC stands in for it.
    const { price, direction, approximate } = levels.settlement;
    const up = direction === "above";
    const ay = arrowY;
    const ax = right + 9;
    const tip = up ? `M${fx(ax - 4)} ${fx(ay + 8)}L${fx(ax)} ${fx(ay)}L${fx(ax + 4)} ${fx(ay + 8)}Z` : `M${fx(ax - 4)} ${fx(ay)}L${fx(ax)} ${fx(ay + 8)}L${fx(ax + 4)} ${fx(ay)}Z`;
    body.push(`<g class="settlement-arrow ${direction}"><title>${approximate ? "Prior close (settlement not known)" : "Settlement"} ${esc(formatPrice(price, symbol))}</title><path d="${tip}" fill="${approximate ? "none" : t.settlement}" stroke="${t.settlement}" stroke-width="1"/><text x="${fx(ax + 7)}" y="${fx(ay + 7.5)}" font-size="9" font-family="${t.mono}" fill="${t.settlement}">${esc(formatPrice(price, symbol))}</text></g>`);
  }
  if (badgeSvgs.length) body.push(`<g class="badges">${badgeSvgs.join("")}</g>`);
  if (layers.positions?.length) body.push(positionsLayer(ctx, layers.positions));
  if (layers.annotations?.length) {
    const notes = annotationsLayer({ ...ctx, obstacles: [...posLabelRects, ...levels.labelRects, ...badgeRects] }, layers.annotations);
    report.offScaleNotes.push(...notes.offScale);
    report.dropped.push(...notes.dropped);
    body.push(notes.svg);
  }

  // Header: title, then symbol/timeframe/window in CT. No legend (standard above); the subtitle
  // compacts only when the full text would not fit the plot width on its own.
  const first = bars[0];
  const last = bars[n - 1];
  const formingNote = doc.forming_bar_elapsed_minutes !== undefined ? ` · forming ${doc.forming_bar_elapsed_minutes}m/${doc.timeframe}` : "";
  const fullSub = n ? `${symbol} · ${doc.timeframe} · ${ctParts(first.time).md} ${ctParts(first.time).hm} – ${ctParts(last.time).md} ${ctParts(last.time).hm} CT · ${n} bars${formingNote}` : `${symbol} · ${doc.timeframe} · no bars`;
  const compactSub = n ? `${symbol} · ${doc.timeframe} · ${ctParts(first.time).hm}–${ctParts(last.time).hm} CT${formingNote}` : fullSub;
  const drillSub = `${symbol} · ${doc.timeframe}${formingNote ? ` · ${doc.forming_bar_elapsed_minutes} min in` : ""}`;
  const sub = options.compactHeader && n ? drillSub : left + 2 + fullSub.length * 6.05 + 12 <= right ? fullSub : compactSub;
  const head = [
    doc.title ? `<text x="${fx(left + 2)}" y="18" font-size="14" font-weight="700" fill="${t.text}">${esc(doc.title)}</text>` : "",
    `<text x="${fx(left + 2)}" y="${doc.title ? 33 : 17}" font-size="10.5" fill="${t.muted}">${esc(sub)}</text>`,
  ];
  // Cant-tell is not a legend: nothing is drawn for these series, so the absence is named in the
  // plot corner (the QQE pane precedent), never as a colour key for a drawn line.
  if (cantTell.length) {
    body.push(`<g class="cant-tell">${cantTell.map((note, i) => `<text x="${fx(left + 2)}" y="${fx(top + 11 + i * 11)}" font-size="8" fill="${t.muted}">${esc(note)}</text>`).join("")}</g>`);
  }
  const label = `${doc.title ? `${doc.title}. ` : ""}${symbol} ${doc.timeframe} chart, ${n} bars`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-family="${t.font.replace(/"/g, "'")}" style="font-variant-numeric:tabular-nums">`,
    `<title>${esc(label)}</title>`,
    `<desc>${esc(`Rendered by MogMine from archived ${symbol} ${doc.timeframe} candles, ${doc.from} to ${doc.to}. Prices and times come from archived candles; the price scale also covers in-document positions, levels and shelves.`)}</desc>`,
    `<defs><clipPath id="mm-plot"><rect x="${fx(left)}" y="${fx(top)}" width="${fx(right - left)}" height="${fx(priceBottom - top)}"/></clipPath>`
      + `<clipPath id="mm-all"><rect x="${fx(left)}" y="${fx(top)}" width="${fx(right - left)}" height="${fx(plotH)}"/></clipPath>`
      + `</defs>`,
    `<rect width="${W}" height="${H}" fill="${t.bg}" rx="8"/>`,
    ...head,
    ...body,
    `</svg>`,
  ].join("\n");
}

/** Compact volume for the pane scale: 950, 12.4K, 1.2M. */
function formatVolume(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}
