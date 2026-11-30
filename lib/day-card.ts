// CD-4 Day Card and shared card graphics (docs/23 §2, §6, OD-46).
import { clampScore } from "./mood.ts";
import type { EnvironmentBands } from "./split-stats.ts";
import { DEFAULT_CARD_THEME, getCardLayout } from "./shareCard.ts";
import type { CardLayoutDimensions, CardSize } from "./shareCard.ts";
import { getTheme } from "./theme.ts";
import type { ChartTheme } from "./theme.ts";

export { buildDayCardData } from "./split-stats.ts";
export interface DayCardTradeItem {
  id: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  entryTime: string;
  exitTime: string | null;
  holdTimeText: string;
  /** Account R (`resultR`): gross P&L ÷ R size. Null while open or when P&L cannot be computed. */
  resultR: number | null;
  formattedR: string;
  points: number | null;
  formattedPoints: string;
  pnl: number | null;
  formattedPnl: string | null;
  playbookName: string | null;
  rulesFollowed: number;
  rulesTotal: number;
  adherenceText: string;
  status: "open" | "closed";
}

export interface PlaybookDayCount {
  playbookId: string;
  name: string;
  count: number;
  netR: number | null;
}

export interface DayCardData {
  sessionDate: string;
  dateLabel: string;
  shield: boolean;
  tradeCount: number;
  closedTradeCount: number;
  openTradeCount: number;
  netR: number | null;
  scoredTradeCount: number;
  formattedNetR: string;
  netPoints: number;
  formattedNetPoints: string;
  netMoney: number | null;
  formattedNetMoney: string | null;
  winCount: number;
  lossCount: number;
  scratchCount: number;
  winRate: number | null;
  rulesFollowed: number;
  rulesTotal: number;
  adherencePercent: number | null;
  playbookBreakdown: PlaybookDayCount[];
  trades: DayCardTradeItem[];
  byEnvironment?: EnvironmentBands<DayCardData>;
}

export function formatDayBand(summary: DayCardData): string {
  const money = summary.formattedNetMoney ? ` · ${summary.formattedNetMoney}` : "";
  return `${summary.formattedNetR} (${summary.scoredTradeCount} scored) · ${summary.tradeCount} trades · ${summary.winCount}/${summary.closedTradeCount} W · ${summary.rulesFollowed}/${summary.rulesTotal} rules${money}`;
}
/**
 * File name for an exported Day Card PNG (docs/23 §2, §6, UX-72).
 * Never includes dollar figures, contract quantity, account IDs or balance.
 */
export function dayCardFileName(sessionDateStr: string, size: CardSize = "4:5"): string {
  const cleanDate = sessionDateStr.replace(/[^0-9\-]/g, "");
  const sizeSuffix = size === "4:5" ? "" : `-${size.replace(":", "x")}`;
  return `day-${cleanDate}-card${sizeSuffix}.png`;
}
// Mood Shape drawing and pointer geometry.
export interface MoodPathOptions {
  /** Width and height of the square drawing, in user units. */
  size: number;
  /** Space kept clear around the outermost radius. */
  padding?: number;
  /** Radius fraction used for a score of 0, so a low spoke does not collapse into the centre. */
  floor?: number;
  /** Radius fraction an unknown spoke is drawn at. It is dashed and carries no meaning. */
  unknownRadius?: number;
}

export interface MoodPoint {
  x: number;
  y: number;
  /** Radians, 0 = right, measured clockwise in screen space. */
  angle: number;
  known: boolean;
  /** Where the spoke ends at a score of 1. */
  axisX: number;
  axisY: number;
}

export interface MoodGeometry {
  center: number;
  radius: number;
  /** Closed blob for the fill. */
  fill: string;
  /** Outline segments whose two ends are both scored. */
  solid: string;
  /** Outline segments that touch an unknown spoke. */
  dashed: string;
  points: MoodPoint[];
}

const fmt = (value: number) => (Math.round(value * 100) / 100).toString();

/** Angle of spoke `index` of `count`, first spoke at the top, clockwise. */
export function spokeAngle(index: number, count: number) {
  return -Math.PI / 2 + (index * 2 * Math.PI) / count;
}

/** Map a 0–1 score to a radius fraction above the floor. */
export function scoreRadius(value: number, floor: number) {
  return floor + clampScore(value) * (1 - floor);
}

/**
 * The blob outline: a closed uniform Catmull-Rom curve through one point per spoke, as cubic Béziers.
 * Same family as d3-shape's `curveCatmullRomClosed`, written out so segments can be split into
 * solid (both ends scored) and dashed (an end is unknown). Returns null below three spokes.
 */
export function moodPath(values: Array<number | null>, options: MoodPathOptions): MoodGeometry | null {
  const count = values.length;
  if (count < 3) return null;
  const padding = options.padding ?? 2;
  const floor = options.floor ?? 0.12;
  const unknownRadius = options.unknownRadius ?? 0.5;
  const center = options.size / 2;
  const radius = Math.max(0, center - padding);
  const points: MoodPoint[] = values.map((value, index) => {
    const angle = spokeAngle(index, count);
    const fraction = value == null ? scoreRadius(unknownRadius, floor) : scoreRadius(value, floor);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: center + cos * radius * fraction,
      y: center + sin * radius * fraction,
      angle,
      known: value != null,
      axisX: center + cos * radius,
      axisY: center + sin * radius,
    };
  });
  const at = (index: number) => points[(index + count) % count];
  const segment = (index: number) => {
    const p0 = at(index - 1);
    const p1 = at(index);
    const p2 = at(index + 1);
    const p3 = at(index + 2);
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    return `C${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(p2.x)},${fmt(p2.y)}`;
  };
  const move = (point: MoodPoint) => `M${fmt(point.x)},${fmt(point.y)}`;
  const fill = `${move(points[0])}${points.map((_, index) => segment(index)).join("")}Z`;
  const solid: string[] = [];
  const dashed: string[] = [];
  points.forEach((point, index) => {
    const piece = `${move(point)}${segment(index)}`;
    (point.known && at(index + 1).known ? solid : dashed).push(piece);
  });
  return { center, radius, fill, solid: solid.join(""), dashed: dashed.join(""), points };
}

/** Score at a point dragged along spoke `index`: the projection onto the axis, clamped to 0–1. */
export function scoreAtPoint(x: number, y: number, index: number, count: number, size: number, options: Pick<MoodPathOptions, "padding" | "floor"> = {}) {
  const padding = options.padding ?? 2;
  const floor = options.floor ?? 0.12;
  const center = size / 2;
  const radius = Math.max(1e-9, center - padding);
  const angle = spokeAngle(index, count);
  const along = ((x - center) * Math.cos(angle) + (y - center) * Math.sin(angle)) / radius;
  return Number(fmt(clampScore((along - floor) / (1 - floor))));
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let shortened = text;
  while (shortened.length > 1 && ctx.measureText(`${shortened}…`).width > maxWidth) {
    shortened = shortened.slice(0, -1);
  }
  return `${shortened}…`;
}
export interface RenderDayCardOptions {
  theme?: ChartTheme;
  size?: CardSize;
}

/**
 * Render Day Card onto a 2D canvas context using the shared CARD_LAYOUT_TABLE frame (docs/23 §2, §6).
 * Supports 4:5, 9:16 and 1:1 layouts. Respects Shield privacy mode and Invariant 5 (no hardcoded gold).
 */
export function renderDayCardCanvas(
  ctx: CanvasRenderingContext2D,
  data: DayCardData,
  themeOrOptions?: ChartTheme | RenderDayCardOptions,
  sizeArg?: CardSize,
) {
  let theme: ChartTheme;
  let size: CardSize = "4:5";

  if (themeOrOptions && "chartBg" in themeOrOptions) {
    theme = themeOrOptions;
    if (sizeArg) size = sizeArg;
  } else if (themeOrOptions && typeof themeOrOptions === "object") {
    theme = themeOrOptions.theme ?? (typeof document !== "undefined" ? getTheme() : DEFAULT_CARD_THEME);
    size = themeOrOptions.size ?? sizeArg ?? "4:5";
  } else {
    theme = typeof document !== "undefined" ? getTheme() : DEFAULT_CARD_THEME;
    if (sizeArg) size = sizeArg;
  }

  const layout: CardLayoutDimensions = getCardLayout(size);

  const gradient = ctx.createLinearGradient(0, 0, layout.width, layout.height);
  gradient.addColorStop(0, theme.elevated);
  gradient.addColorStop(1, theme.chartBg);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.width, layout.height);

  // 1px gold top edge specular highlight (Invariant 5, docs/23 §2)
  ctx.fillStyle = theme.goldMid;
  ctx.fillRect(0, 0, layout.width, 1);

  ctx.strokeStyle = theme.chartBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, layout.width - 1, layout.height - 1);

  const headerY = layout.header.y;
  ctx.fillStyle = theme.textMuted;
  ctx.font = "700 24px system-ui";
  ctx.fillText(`DAY · ${data.sessionDate}`, layout.paddingX, headerY + 28);

  if (data.shield) {
    ctx.textAlign = "right";
    ctx.font = "700 24px system-ui";
    ctx.fillStyle = theme.goldMid;
    ctx.fillText("SHIELD", layout.width - layout.paddingX, headerY + 28);
    ctx.textAlign = "left";
  }

  ctx.fillStyle = theme.textPrimary;
  ctx.font = "850 54px system-ui";
  const dateHeading = fitText(ctx, data.dateLabel, layout.width - layout.paddingX * 2 - 160);
  ctx.fillText(dateHeading, layout.paddingX, headerY + 92);

  if (data.byEnvironment) {
    const bands = [["Trading", data.byEnvironment.trading], ["Practice", data.byEnvironment.practice]] as const;
    for (const [index, [label, summary]] of bands.entries()) {
      const y = layout.main.y + 90 + index * Math.floor(layout.main.height / 2);
      ctx.font = "800 32px system-ui";
      ctx.fillStyle = theme.goldMid;
      ctx.fillText(label, layout.paddingX, y);
      ctx.font = "650 24px ui-monospace, monospace";
      ctx.fillStyle = theme.textPrimary;
      ctx.fillText(fitText(ctx, formatDayBand(summary), layout.main.width), layout.paddingX, y + 48);
    }
    return;
  }

  ctx.fillStyle = theme.surface;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(layout.main.x, layout.main.y, layout.main.width, layout.main.height, 20);
  } else {
    ctx.rect(layout.main.x, layout.main.y, layout.main.width, layout.main.height);
  }
  ctx.fill();

  ctx.strokeStyle = theme.chartBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const mainPadding = layout.main.innerMargin + 16;
  const mainX = layout.main.x + mainPadding;
  const mainW = layout.main.width - mainPadding * 2;
  const mainTopY = layout.main.y + 40;

  if (data.tradeCount === 0) {
    const centerY = layout.main.y + layout.main.height / 2;
    ctx.textAlign = "center";
    ctx.fillStyle = theme.goldMid;
    ctx.font = "800 32px system-ui";
    ctx.fillText("NO TRADES EXECUTED", layout.width / 2, centerY - 24);

    ctx.fillStyle = theme.textMuted;
    ctx.font = "550 22px system-ui";
    ctx.fillText("Discipline maintained · Zero forced setups", layout.width / 2, centerY + 18);

    ctx.font = "600 20px ui-monospace, monospace";
    ctx.fillText("n = 0 trades", layout.width / 2, centerY + 54);
    ctx.textAlign = "left";
  } else {
    ctx.fillStyle = theme.goldMid;
    ctx.font = "800 22px system-ui";
    ctx.fillText(`SESSION TRADES (${data.tradeCount})`, mainX, mainTopY);

    const maxRows = size === "1:1" ? 4 : size === "4:5" ? 6 : 9;
    const tradesToRender = data.trades.slice(0, maxRows);
    const rowH = Math.min(84, Math.floor((layout.main.height - 80) / maxRows));

    tradesToRender.forEach((tr, idx) => {
      const rowY = mainTopY + 24 + idx * rowH;

      ctx.fillStyle = theme.elevated;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(mainX, rowY, mainW, rowH - 10, 10);
      } else {
        ctx.rect(mainX, rowY, mainW, rowH - 10);
      }
      ctx.fill();

      ctx.strokeStyle = theme.chartBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      const itemMidY = rowY + (rowH - 10) / 2;

      ctx.fillStyle = tr.direction === "LONG" ? theme.profit : theme.risk;
      ctx.font = "800 22px ui-monospace, monospace";
      const dirSymbol = tr.direction === "LONG" ? "▲" : "▼";
      ctx.fillText(`${tr.symbol} ${dirSymbol}`, mainX + 16, itemMidY + 6);

      if (tr.playbookName) {
        ctx.font = "700 16px system-ui";
        const pbText = tr.playbookName.toUpperCase();
        const pbW = ctx.measureText(pbText).width;
        const pillLeft = mainX + 130;
        ctx.fillStyle = theme.surface;
        ctx.fillRect(pillLeft, itemMidY - 14, pbW + 16, 26);
        ctx.strokeStyle = theme.goldMid;
        ctx.lineWidth = 1;
        ctx.strokeRect(pillLeft, itemMidY - 14, pbW + 16, 26);

        ctx.fillStyle = theme.goldLight;
        ctx.fillText(pbText, pillLeft + 8, itemMidY + 5);
      }

      if (tr.rulesTotal > 0) {
        ctx.fillStyle = tr.rulesFollowed === tr.rulesTotal ? theme.profit : theme.textMuted;
        ctx.font = "650 18px system-ui";
        ctx.fillText(`✓ ${tr.adherenceText} RULES`, mainX + 370, itemMidY + 6);
      }

      // Col 4: Outcome (Hero R / points). Privacy sweep: NEVER show dollars or contracts!
      ctx.textAlign = "right";
      ctx.font = "750 24px ui-monospace, monospace";
      const outcomeTone = tr.resultR != null ? (tr.resultR >= 0 ? theme.profit : theme.risk) : theme.textPrimary;
      ctx.fillStyle = outcomeTone;
      ctx.fillText(tr.formattedR, mainX + mainW - 16, itemMidY + 6);
      ctx.textAlign = "left";
    });

    if (data.tradeCount > maxRows) {
      const overflowCount = data.tradeCount - maxRows;
      ctx.fillStyle = theme.textMuted;
      ctx.font = "600 18px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(`+ ${overflowCount} more ${overflowCount === 1 ? "trade" : "trades"} in session`, layout.width / 2, layout.main.y + layout.main.height - 18);
      ctx.textAlign = "left";
    }
  }

  const statsY = layout.stats.y;
  const colWidth = Math.floor(layout.main.width / 3);

  const x0 = layout.paddingX + 16;
  ctx.fillStyle = theme.textMuted;
  ctx.font = "650 22px system-ui";
  ctx.fillText("TRADES", x0, statsY + 28);

  ctx.fillStyle = theme.textPrimary;
  ctx.font = "750 32px ui-monospace, monospace";
  ctx.fillText(`n = ${data.tradeCount}`, x0, statsY + 68);

  const x1 = layout.paddingX + colWidth + 16;
  ctx.fillStyle = theme.textMuted;
  ctx.font = "650 22px system-ui";
  ctx.fillText("NET R", x1, statsY + 28);

  const netRTone = data.netR != null ? (data.netR >= 0 ? theme.profit : theme.risk) : theme.textPrimary;
  ctx.fillStyle = netRTone;
  ctx.font = "750 32px ui-monospace, monospace";
  ctx.fillText(data.formattedNetR, x1, statsY + 68);

  ctx.fillStyle = theme.textMuted;
  ctx.font = "600 18px ui-monospace, monospace";
  ctx.fillText(data.formattedNetPoints, x1, statsY + 94);

  const x2 = layout.paddingX + colWidth * 2 + 16;
  ctx.fillStyle = theme.textMuted;
  ctx.font = "650 22px system-ui";
  ctx.fillText("PROCESS", x2, statsY + 28);

  ctx.fillStyle = data.adherencePercent != null && data.adherencePercent >= 80 ? theme.profit : theme.goldMid;
  ctx.font = "750 32px ui-monospace, monospace";
  const adherenceLabel = data.adherencePercent != null ? `${data.adherencePercent}%` : "—";
  ctx.fillText(adherenceLabel, x2, statsY + 68);

  ctx.fillStyle = theme.textMuted;
  ctx.font = "600 18px system-ui";
  const rulesDetail = data.rulesTotal > 0 ? `${data.rulesFollowed}/${data.rulesTotal} RULES` : "NO RULES";
  ctx.fillText(rulesDetail, x2, statsY + 94);

  let ctxY = layout.context.y + 24;

  if (data.playbookBreakdown.length > 0) {
    ctx.fillStyle = theme.goldMid;
    ctx.font = "800 22px system-ui";
    ctx.fillText("PLAYBOOKS", layout.paddingX + 16, ctxY);

    const pbSummary = data.playbookBreakdown.map((pb) => `${pb.name} (${pb.count})`).join(" · ");
    ctx.fillStyle = theme.textPrimary;
    ctx.font = "650 22px system-ui";
    ctx.fillText(fitText(ctx, pbSummary, layout.main.width - 200), layout.paddingX + 180, ctxY);
    ctxY += 34;
  }

  if (data.closedTradeCount > 0) {
    ctx.fillStyle = theme.textMuted;
    ctx.font = "650 20px system-ui";
    const winRateText = data.winRate != null ? ` · ${data.winRate}% WIN RATE` : "";
    const sessionRecord = `${data.winCount}W · ${data.lossCount}L · ${data.scratchCount}BE${winRateText}`;
    ctx.fillText(sessionRecord, layout.paddingX + 16, ctxY);
    ctxY += 30;
  }

  ctx.fillStyle = theme.goldLight;
  ctx.font = "700 20px system-ui";
  ctx.fillText("PROCESS BEATS OUTCOME · DISCIPLINED EXECUTION", layout.paddingX + 16, ctxY);

  const footerY = layout.footer.y + 24;
  ctx.fillStyle = theme.textMuted;
  ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(`MOGMINE · ${data.sessionDate}`, layout.paddingX + 16, footerY);

  ctx.textAlign = "right";
  ctx.fillText(`n = ${data.tradeCount}`, layout.width - layout.paddingX - 16, footerY);
  ctx.textAlign = "left";
}
