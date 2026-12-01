// Overlay layers of the SVG chart: levels, shelves, positions, annotations. Pure string builders over a shared context.
import { formatPrice } from "../format.ts";
import { specFor } from "../trades.ts";
import type { ChartAnnotationInput, ChartLevelInput, ChartPositionInput, ChartShelfInput } from "./document.ts";
import { esc, fx } from "./geometry.ts";
import type { SvgTheme } from "./theme.ts";
import type { DroppedLabel, OffScaleLevel } from "./telemetry.ts";
import type { LevelRole } from "../chart-levels.ts";

export interface LayerCtx {
  t: SvgTheme;
  symbol: string;
  /** Plot rectangle (price pane). Marks are clipped to it. */
  left: number; right: number; top: number; bottom: number;
  /** Width of the price gutter right of the plot. */
  gutter: number;
  y(price: number): number;
  /** X of a UTC instant on the bar axis, clamped to the plot. */
  xAt(ms: number): number;
}

const HALO = (t: SvgTheme) => `stroke="${t.bg}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`;
const RANK: Record<LevelRole, number> = { adr: 3, resistance: 2, support: 2, neutral: 1 };
/** Dash style repeats the role so levels never rely on colour alone. */
const DASH: Record<LevelRole, string> = { resistance: "7 4", support: "", adr: "2 3 7 3", neutral: "1.5 3.5" };

export interface MergedLevel { price: number; role: LevelRole; names: string }

/** One line per tick (equal prices share a label, like chart-levels), highest first. */
export function mergeLevels(levels: readonly ChartLevelInput[], symbol: string): MergedLevel[] {
  const tick = specFor(symbol)?.tickSize ?? 0.25;
  const groups = new Map<number, ChartLevelInput[]>();
  for (const level of levels) {
    const key = Math.round(level.price / tick);
    groups.set(key, [...(groups.get(key) ?? []), level]);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, group]) => ({
    price: group[0].price,
    role: group.map((l) => l.role).reduce((best, r) => (RANK[r] > RANK[best] ? r : best)),
    names: [...new Set(group.map((l) => l.label))].join(" / "),
  }));
}

/** Level rays, a name above each ray at the right, and price pills in the gutter. Returns the pills' y for the axis. */
export function levelsLayer(c: LayerCtx, levels: readonly ChartLevelInput[]): { svg: string; pillYs: number[]; displaced: number; offScale: OffScaleLevel[]; dropped: DroppedLabel[] } {
  const { t } = c;
  const merged = mergeLevels(levels, c.symbol);
  const visible = merged.filter((l) => c.y(l.price) >= c.top && c.y(l.price) <= c.bottom);
  const offScale: OffScaleLevel[] = merged.filter((l) => !visible.includes(l)).map((l) => ({ label: l.names, price: l.price, direction: c.y(l.price) < c.top ? "above" : "below" }));
  const dropped: DroppedLabel[] = [];
  // Off-scale levels become directional badges at the plot edge (at most 3 per side); the rest are dropped with a reason.
  const badges: string[] = [];
  (["above", "below"] as const).forEach((dir) => {
    offScale.filter((o) => o.direction === dir).forEach((o, i) => {
      if (i >= 3) { dropped.push({ label: o.label, reason: "badge_cap" }); return; }
      const up = dir === "above";
      const by = up ? c.top + 2 + i * 15 : c.bottom - 15 - i * 15;
      const color = t.levels[merged.find((m) => m.names === o.label)?.role ?? "neutral"];
      const tri = up ? `M${fx(c.left + 8)} ${fx(by + 10)}L${fx(c.left + 13)} ${fx(by + 3)}L${fx(c.left + 18)} ${fx(by + 10)}Z` : `M${fx(c.left + 8)} ${fx(by + 3)}L${fx(c.left + 13)} ${fx(by + 10)}L${fx(c.left + 18)} ${fx(by + 3)}Z`;
      badges.push(`<g class="off-scale ${dir}"><path d="${tri}" fill="${color}"/><text x="${fx(c.left + 23)}" y="${fx(by + 10)}" font-size="10" font-weight="600" fill="${color}" ${HALO(t)}>${esc(`${o.label} ${formatPrice(o.price, c.symbol)}`)}</text></g>`);
    });
  });
  const lines = visible.map((l) => {
    const y = c.y(l.price);
    const color = t.levels[l.role];
    const dash = DASH[l.role] ? ` stroke-dasharray="${DASH[l.role]}"` : "";
    return `<line x1="${fx(c.left)}" y1="${fx(y)}" x2="${fx(c.right)}" y2="${fx(y)}" stroke="${color}" stroke-width="1.25"${dash}/>`
      + `<text x="${fx(c.right - 6)}" y="${fx(y - 4)}" text-anchor="end" font-size="10" font-weight="600" fill="${color}" ${HALO(t)}>${esc(l.names)}</text>`;
  });
  // Pills: keep 15 px apart by pushing down, then clamp back up from the bottom edge. Deterministic.
  const ys = visible.map((l) => c.y(l.price));
  for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i], ys[i - 1] + 15);
  if (ys.length > 0) ys[ys.length - 1] = Math.min(ys[ys.length - 1], c.bottom + 6);
  for (let i = ys.length - 2; i >= 0; i -= 1) ys[i] = Math.min(ys[i], ys[i + 1] - 15);
  const pills = visible.map((l, i) => {
    const color = t.levels[l.role];
    return `<rect x="${fx(c.right + 2)}" y="${fx(ys[i] - 7)}" width="${fx(c.gutter - 4)}" height="14" rx="3" fill="${color}"/>`
      + `<text x="${fx(c.right + c.gutter / 2)}" y="${fx(ys[i] + 3.5)}" text-anchor="middle" font-size="10" font-weight="700" font-family="${t.mono}" fill="${t.pillText}">${esc(formatPrice(l.price, c.symbol))}</text>`;
  });
  const displaced = ys.filter((yy, i) => Math.abs(yy - c.y(visible[i].price)) > 1).length;
  const body = lines.join("");
  return {
    svg: lines.length || badges.length ? `<g class="levels"><g clip-path="url(#mm-plot)">${body}</g>${pills.join("")}${badges.join("")}</g>` : "",
    pillYs: ys, displaced, offScale, dropped,
  };
}

const fit = (s: string, px: number, charPx: number) => {
  const max = Math.max(4, Math.floor(px / charPx));
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
};

/** Translucent horizontal bands with a label and their constituent levels. */
export function shelvesLayer(c: LayerCtx, shelves: readonly ChartShelfInput[]): string {
  const { t } = c;
  const width = c.right - c.left - 12;
  const out = shelves.flatMap((s) => {
    const y1 = Math.max(c.top, c.y(s.high));
    const y2 = Math.min(c.bottom, c.y(s.low));
    if (y2 <= y1) return [];
    const tall = y2 - y1 >= 36;
    const roomy = y2 - y1 >= 16;
    const list = s.constituents.join(" · ");
    const head = `${s.label}${list && !tall ? `  ·  ${list}` : ""}`;
    const labelY = roomy ? y1 + 13 : y1 - 4;
    return [
      `<g class="shelf"><title>${esc(`${s.label}: ${s.constituents.join(", ")}`)}</title>`
      + `<rect x="${fx(c.left)}" y="${fx(y1)}" width="${fx(c.right - c.left)}" height="${fx(y2 - y1)}" fill="${t.shelf}" fill-opacity="0.13"/>`
      + `<line x1="${fx(c.left)}" y1="${fx(y1)}" x2="${fx(c.right)}" y2="${fx(y1)}" stroke="${t.shelf}" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<line x1="${fx(c.left)}" y1="${fx(y2)}" x2="${fx(c.right)}" y2="${fx(y2)}" stroke="${t.shelf}" stroke-opacity="0.7" stroke-dasharray="4 3"/>`
      + `<text x="${fx(c.left + 6)}" y="${fx(labelY)}" font-size="10.5" font-weight="700" fill="${t.shelf}" ${HALO(t)}>${esc(fit(head, width, 6))}</text>`
      + (tall && list ? `<text x="${fx(c.left + 6)}" y="${fx(y1 + 26)}" font-size="9.5" fill="${t.muted}" ${HALO(t)}>${esc(fit(list, width, 5.4))}</text>` : "")
      + `</g>`,
    ];
  });
  return out.length ? `<g class="shelves" clip-path="url(#mm-plot)">${out.join("")}</g>` : "";
}

/** The faint stop and target zones with edge lines, the entry line, the exit marker and short labels. */
export function positionsLayer(c: LayerCtx, positions: readonly ChartPositionInput[]): string {
  const { t } = c;
  const label = (x: number, y: number, s: string, color: string, anchor = "end") =>
    `<text x="${fx(x)}" y="${fx(y)}" text-anchor="${anchor}" font-size="9.5" font-weight="700" fill="${color}" ${HALO(t)}>${esc(s)}</text>`;
  const out = positions.map((p) => {
    const x0 = c.xAt(Date.parse(p.entry_at));
    const x1 = p.exit_at ? c.xAt(Date.parse(p.exit_at)) : c.right;
    const w = Math.max(2, x1 - x0);
    const yE = c.y(p.entry);
    const parts: string[] = [];
    const zone = (target: number, color: string, kind: "risk" | "reward") => {
      const y = c.y(target);
      const top = Math.min(y, yE);
      const h = Math.abs(y - yE);
      const below = y > yE;
      const name = kind === "risk" ? "STOP" : "TARGET";
      parts.push(
        `<rect x="${fx(x0)}" y="${fx(top)}" width="${fx(w)}" height="${fx(h)}" fill="${color}" fill-opacity="0.14"/>`
        // Hatching marks the risk zone as well, so it reads without colour.
        + (kind === "risk" ? `<rect x="${fx(x0)}" y="${fx(top)}" width="${fx(w)}" height="${fx(h)}" fill="url(#mm-hatch)" opacity="0.5"/>` : "")
        + `<line x1="${fx(x0)}" y1="${fx(y)}" x2="${fx(x0 + w)}" y2="${fx(y)}" stroke="${color}" stroke-width="1.25" stroke-dasharray="${kind === "risk" ? "5 3" : "9 3"}"/>`
        + label(x0 + w - 4, below ? y + 11 : y - 4, `${name} ${formatPrice(target, c.symbol)}`, color),
      );
    };
    if (p.stop !== undefined) zone(p.stop, t.risk, "risk");
    if (p.target !== undefined) zone(p.target, t.reward, "reward");
    const up = p.side === "long";
    parts.push(
      `<line x1="${fx(x0)}" y1="${fx(yE)}" x2="${fx(x0 + w)}" y2="${fx(yE)}" stroke="${t.entry}" stroke-width="1.5"/>`
      + `<path d="${up ? `M${fx(x0)} ${fx(yE - 6)}L${fx(x0 + 5)} ${fx(yE + 3)}L${fx(x0 - 5)} ${fx(yE + 3)}Z` : `M${fx(x0)} ${fx(yE + 6)}L${fx(x0 + 5)} ${fx(yE - 3)}L${fx(x0 - 5)} ${fx(yE - 3)}Z`}" fill="${t.entry}" stroke="${t.bg}" stroke-width="1"/>`
      + label(x0 + 8, yE - 5, `${up ? "LONG" : "SHORT"} ${formatPrice(p.entry, c.symbol)}`, t.text, "start"),
    );
    if (p.exit !== undefined) {
      const yX = c.y(p.exit);
      parts.push(
        `<path d="M${fx(x1)} ${fx(yX - 6)}L${fx(x1 + 6)} ${fx(yX)}L${fx(x1)} ${fx(yX + 6)}L${fx(x1 - 6)} ${fx(yX)}Z" fill="${t.bg}" stroke="${t.entry}" stroke-width="1.75"/>`
        + label(x1 - 10, yX + 3, `EXIT ${formatPrice(p.exit, c.symbol)}`, t.text),
      );
    }
    return `<g class="position">${parts.join("")}</g>`;
  });
  return out.length ? `<g class="positions" clip-path="url(#mm-plot)">${out.join("")}</g>` : "";
}

/** A dot at (time, price) with a short note beside it. */
export function annotationsLayer(c: LayerCtx, notes: readonly ChartAnnotationInput[]): string {
  const { t } = c;
  const out = notes.flatMap((n) => {
    const x = c.xAt(Date.parse(n.at));
    const y = c.y(n.price);
    if (y < c.top || y > c.bottom) return [];
    const flip = x > c.right - 150;
    return [`<g class="note"><circle cx="${fx(x)}" cy="${fx(y)}" r="3.5" fill="${t.text}" stroke="${t.bg}" stroke-width="1.5"/>`
      + `<text x="${fx(flip ? x - 7 : x + 7)}" y="${fx(y - 6)}" text-anchor="${flip ? "end" : "start"}" font-size="10.5" fill="${t.text}" ${HALO(t)}>${esc(n.text)}</text></g>`];
  });
  return out.length ? `<g class="annotations" clip-path="url(#mm-plot)">${out.join("")}</g>` : "";
}
