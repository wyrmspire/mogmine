"use client";
// Crosshair for the drill charts. The time line shows on every chart at once; the price line only where the pointer is.
import { snapToTick } from "@/lib/chart-svg/drag-handles";
import { barIndexAt, ctParts } from "@/lib/chart-svg/geometry";
import { formatPrice } from "@/lib/format";
import { DRILL_SYMBOL, DRILL_TICK } from "@/lib/scenario/drill";
import type { DrillPicture } from "@/lib/scenario/drill-chart";

export interface Cross { chart: string; time: number | null; price: number | null }

/** What the pointer is over. Past the last candle there is a price but no time. */
export function crossAt(chart: string, p: DrillPicture, x: number, y: number): Cross | null {
  const { plot } = p;
  if (x < plot.left || x > plot.right || y < plot.top || y > plot.bottom) return null;
  const i = Math.round((x - plot.firstX) / plot.step);
  const price = p.high - ((y - plot.top) / (plot.bottom - plot.top)) * (p.high - p.low);
  return { chart, time: p.bars[Math.max(0, i)]?.time ?? null, price: snapToTick(price, DRILL_TICK) };
}

export function ScenarioCrosshair({ chart, picture, cross, width, height }: { chart: string; picture: DrillPicture; cross: Cross | null; width: number; height: number }) {
  if (!cross) return null;
  const { plot, bars } = picture;
  const i = cross.time === null ? -1 : barIndexAt(bars, cross.time);
  const bar = i < 0 ? null : bars[i];
  const x = plot.firstX + i * plot.step;
  const y = cross.chart === chart && cross.price !== null ? plot.top + ((picture.high - cross.price) / (picture.high - picture.low)) * (plot.bottom - plot.top) : null;
  const tagX = Math.max(plot.left, Math.min(plot.right - 40, x - 20));
  const p = (n: number) => formatPrice(n, DRILL_SYMBOL);
  return (
    <svg className="scn-cross" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {bar && <>
        <line x1={x} x2={x} y1={plot.top} y2={height - 22} />
        <rect x={tagX} y={height - 20} width={40} height={17} rx={4} />
        <text x={tagX + 20} y={height - 8} textAnchor="middle">{ctParts(bar.time).hm}</text>
        <rect x={plot.left} y={plot.top} width={Math.min(258, plot.right - plot.left)} height={17} rx={4} />
        <text x={plot.left + 6} y={plot.top + 12}>{`O ${p(bar.open)} H ${p(bar.high)} L ${p(bar.low)} C ${p(bar.close)}`}</text>
      </>}
      {y !== null && <>
        <line x1={plot.left} x2={plot.right} y1={y} y2={y} />
        <rect x={plot.right + 1} y={y - 9} width={width - plot.right - 2} height={18} rx={4} />
        <text x={(plot.right + width) / 2} y={y + 4} textAnchor="middle">{p(cross.price!)}</text>
      </>}
    </svg>
  );
}
