// Session marks on the live chart (board row `session-marks-everywhere`): the same faint vertical lines at
// the 08:30 open, noon and 15:00 close (Central) that the drawn pictures carry (PR #444,
// `lib/chart-svg/session-marks.ts`), here as a canvas primitive on the candle series. The moments come from
// the shared `sessionMarkTimes`, so the live chart and a drawn picture never disagree about where a mark
// stands. The word sits at the foot of its line, just above the time axis. Canvas only (Invariant 1),
// colours from theme tokens (Invariant 5). Marks never feed autoscale.
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from "lightweight-charts";
// Relative with extension so node tests and the Chrome check can load this file directly.
import type { SessionMarkTime } from "../lib/chart-svg/session-marks.ts";
import type { ChartTheme } from "../lib/theme.ts";

/** Closest two marks may stand, px — the same gap the SVG renderer keeps. */
const MIN_GAP_PX = 56;
const FONT = "500 8px ui-monospace, SFMono-Regular, Menlo, monospace";
// The SVG marks draw at stroke-opacity 0.24 in the muted tone; the live lines match.
const LINE_ALPHA = 0.24;
/** When marks crowd, the SVG keeps opens first, then closes, then noons. */
const PRIORITY: Record<SessionMarkTime["word"], number> = { open: 0, close: 1, noon: 2 };

export class SessionMarksPrimitive implements ISeriesPrimitive<Time> {
  private attachment?: SeriesAttachedParameter<Time>;
  private marks: readonly SessionMarkTime[] = [];
  private barTimes: readonly number[] = [];
  private theme?: ChartTheme;
  private readonly views: readonly IPrimitivePaneView[] = [
    { zOrder: () => "bottom", renderer: () => ({ draw: (target: CanvasRenderingTarget2D) => this.draw(target) }) },
  ];

  attached(param: SeriesAttachedParameter<Time>) { this.attachment = param; }
  detached() { this.attachment = undefined; }
  paneViews() { return this.views; }
  /** Marks are clock lines, not prices: never widen the price scale for one. */
  autoscaleInfo() { return null; }

  /** `barTimes` are the displayed bars' open times (ms): a mark is placed from the bar that holds it, so a
   * window ending exactly on the close still marks it (the close falls at that last bar's right edge). */
  update(marks: readonly SessionMarkTime[], theme: ChartTheme, barTimes: readonly number[]) {
    this.marks = marks;
    this.barTimes = barTimes;
    this.theme = theme;
    this.attachment?.requestUpdate();
  }

  /** The marks at this paint's scale, in time order: each mark's line x in media px, or omitted when crowded out. */
  placedMarks(paneWidth: number): { word: SessionMarkTime["word"]; x: number }[] {
    const { attachment } = this;
    if (!attachment || !this.marks.length) return [];
    const scale = attachment.chart.timeScale();
    const spacing = scale.options().barSpacing;
    const kept: { word: SessionMarkTime["word"]; time: number; x: number }[] = [];
    const ordered = [...this.marks].sort((a, b) => PRIORITY[a.word] - PRIORITY[b.word] || a.time - b.time);
    for (const mark of ordered) {
      const barTime = this.barTimes[mark.barIndex];
      if (barTime == null) continue;
      const centre = scale.timeToCoordinate(Math.floor(barTime / 1000) as UTCTimestamp);
      if (centre == null) continue;
      // timeToCoordinate gives the bar's centre; the line stands on the left edge of the bar that
      // opens at the mark moment, shifted by how far through that bar the moment falls.
      const x = centre - spacing / 2 + mark.fraction * spacing;
      if (x < 0 || x > paneWidth) continue;
      if (kept.every((k) => Math.abs(k.x - x) >= MIN_GAP_PX)) kept.push({ word: mark.word, time: mark.time, x });
    }
    return kept.sort((a, b) => a.time - b.time).map(({ word, x }) => ({ word, x }));
  }

  private draw(target: CanvasRenderingTarget2D) {
    const { attachment, theme } = this;
    if (!attachment || !theme || !this.marks.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize: pane }) => {
      const placed = this.placedMarks(pane.width);
      if (!placed.length) return;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = theme.textMuted;
      ctx.globalAlpha = LINE_ALPHA;
      for (const mark of placed) {
        const x = Math.round(mark.x) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, pane.height);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.textMuted;
      ctx.font = FONT;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      for (const mark of placed) ctx.fillText(mark.word, mark.x + 3, pane.height - 4);
      ctx.restore();
    });
  }
}
