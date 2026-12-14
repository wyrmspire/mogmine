"use client";
// The draggable trade on top of the drill chart. It shares the chart's own price scale (RenderReport.plot), and all
// price maths comes from lib/chart-svg/drag-handles. It is an SVG in the same pixel space, not positioned boxes.
import { useRef } from "react";
import { applyDrag, priceForY, yForPrice } from "@/lib/chart-svg/drag-handles";
import type { DragHandleKind, PriceScale, TradeGeometry } from "@/lib/chart-svg/drag-handles";
import { formatPrice } from "@/lib/format";
import { DRILL_SYMBOL, DRILL_TICK } from "@/lib/scenario/drill";
import type { DrillPicture, TradeSpan } from "@/lib/scenario/drill-chart";

const KINDS: DragHandleKind[] = ["target", "entry", "stop"];
const NAME: Record<DragHandleKind, string> = { entry: "Entry", stop: "Stop", target: "Target" };
const PILL = 22;

interface Props {
  picture: DrillPicture; width: number; height: number; geometry: Required<TradeGeometry>;
  selected?: DragHandleKind; onSelect?(kind: DragHandleKind): void;
  onChange?(g: Required<TradeGeometry>): void;
  /** The move is finished: the chart may rescale now, never mid-drag. */
  onSettle?(g: Required<TradeGeometry>): void;
  /** Lines only, for the bigger-picture chart. */
  readOnly?: boolean;
  /** The finished trade: drawn from its fill to its exit, with the exit marked, and nothing to drag. */
  span?: TradeSpan;
}

export function ScenarioTradeOverlay({ picture, width, height, geometry, selected, onSelect, onChange, onSettle, readOnly = false, span }: Props) {
  const drag = useRef<{ kind: DragHandleKind; grab: number } | null>(null);
  const { plot } = picture;
  const live = !readOnly && !span;
  const x0 = span?.from ?? plot.lastBarX;
  // A finished trade may have lasted seconds. Its box still gets a readable width and its lines run to the price tags;
  // the ring marks where it really ended.
  const x1 = span ? Math.max(span.to, Math.min(plot.right, span.from + 48)) : plot.right;
  const scale: PriceScale = { top: plot.top, bottom: plot.bottom, priceHigh: picture.high, priceLow: picture.low };
  const yOf = (kind: DragHandleKind) => Math.max(plot.top, Math.min(plot.bottom, yForPrice(scale, geometry[kind])));
  const moved = (kind: DragHandleKind, price: number) => applyDrag(geometry, kind, price, DRILL_TICK).geometry as Required<TradeGeometry>;

  // Pills never cover each other: keep price order and push neighbours apart, then back inside the plot.
  const pills = KINDS.map((kind) => ({ kind, y: yOf(kind), at: yOf(kind) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < pills.length; i += 1) pills[i].at = Math.max(pills[i].at, pills[i - 1].at + PILL + 2);
  for (let i = pills.length - 1, floor = plot.bottom; i >= 0; i -= 1) { pills[i].at = Math.min(pills[i].at, floor); floor = pills[i].at - PILL - 2; }

  const zone = (kind: "stop" | "target") => {
    const a = yOf("entry");
    const b = yOf(kind);
    return <rect className={`scn-zone ${kind}`} x={x0} y={Math.min(a, b)} width={x1 - x0} height={Math.abs(a - b)} />;
  };
  const finish = () => { if (drag.current) { drag.current = null; onSettle?.(geometry); } };

  return (
    <svg className="scn-overlay" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden={!live || undefined}>
      {zone("target")}{zone("stop")}
      {pills.map(({ kind, y }) => <line key={kind} className={`scn-line ${kind}`} x1={x0} x2={plot.right} y1={y} y2={y} />)}
      {span && span.exit !== null && <circle className="scn-exit" cx={span.to} cy={yForPrice(scale, span.exit)} r={5} />}
      {!readOnly && pills.map(({ kind, y, at }) => (
        <g
          key={kind} className={`scn-handle ${kind}`} data-selected={selected === kind || undefined}
          {...(live ? { role: "slider", tabIndex: 0 } : { pointerEvents: "none" })} aria-label={`${NAME[kind]} price`} aria-orientation="vertical"
          aria-valuemin={0} aria-valuemax={100000} aria-valuenow={geometry[kind]} aria-valuetext={formatPrice(geometry[kind], DRILL_SYMBOL)}
          onFocus={() => onSelect?.(kind)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { kind, grab: e.clientY - y };
            onSelect?.(kind);
          }}
          onPointerMove={(e) => {
            if (drag.current?.kind !== kind) return;
            onChange?.(moved(kind, priceForY(scale, Math.max(plot.top, Math.min(plot.bottom, e.clientY - drag.current.grab)))));
          }}
          onPointerUp={finish}
          onPointerCancel={finish}
          onKeyDown={(e) => {
            const step = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = moved(kind, geometry[kind] + step * DRILL_TICK * (e.shiftKey ? 4 : 1));
            onChange?.(next);
            onSettle?.(next);
          }}
        >
          <rect x={plot.lastBarX} y={at - PILL / 2 - 1} width={width - plot.lastBarX} height={PILL + 2} fill="transparent" />
          <line className="scn-leader" x1={plot.right - 6} y1={y} x2={plot.right + 1} y2={at} />
          <rect className="scn-pill" x={plot.right + 1} y={at - PILL / 2} width={width - plot.right - 2} height={PILL} rx={6} />
          <text x={(plot.right + width) / 2} y={at + 4} textAnchor="middle">{formatPrice(geometry[kind], DRILL_SYMBOL)}</text>
        </g>
      ))}
    </svg>
  );
}
