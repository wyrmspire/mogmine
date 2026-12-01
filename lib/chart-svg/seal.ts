// Practice sealing and Shield (docs/34 P0-3). Both are pure and run BEFORE the renderer, so a sealed or shielded chart is
// built from clean inputs: nothing after the cursor reaches bars, scale extents, indicators or hidden elements.
import type { Candle } from "../trades.ts";
import type { ChartDocument } from "./document.ts";

const TF_MS = { "1m": 60_000, "5m": 300_000, "15m": 900_000 } as const;

export type SealResult = { ok: true; doc: ChartDocument; bars: Candle[]; cursor: number } | { ok: false; error: string };

/** Cuts the document and bars at the cursor. A bar is known only once it has closed by the cursor. */
export function sealDocument(doc: ChartDocument, bars: readonly Candle[], cursorMs: number): SealResult {
  const to = Math.min(Date.parse(doc.to), cursorMs);
  if (Date.parse(doc.from) >= to) return { ok: false, error: "The window starts at or after the Practice cursor, so there is nothing to show yet." };
  const known = (ms: number) => ms < to;
  const layers: ChartDocument["layers"] = { ...doc.layers };
  if (layers.positions) {
    layers.positions = layers.positions.filter((p) => known(Date.parse(p.entry_at))).map((p) => {
      let out = p;
      if (out.exit_at !== undefined && !known(Date.parse(out.exit_at))) {
        const { exit: _e, exit_at: _a, ...open } = out;
        void _e; void _a;
        out = open;
      }
      // Trade grammar is cut at the cursor too: a stop move or partial fill after it is hindsight.
      const { stop_moves, partial_exits, ...base } = out;
      return {
        ...base,
        ...(stop_moves?.some((m) => known(Date.parse(m.at))) ? { stop_moves: stop_moves.filter((m) => known(Date.parse(m.at))) } : {}),
        ...(partial_exits?.some((m) => known(Date.parse(m.at))) ? { partial_exits: partial_exits.filter((m) => known(Date.parse(m.at))) } : {}),
      };
    });
  }
  if (layers.annotations) layers.annotations = layers.annotations.filter((a) => known(Date.parse(a.at)));
  const barMs = TF_MS[doc.timeframe];
  return {
    ok: true, cursor: to,
    doc: { ...doc, to: new Date(to).toISOString(), layers },
    bars: bars.filter((b) => b.time + barMs <= to),
  };
}

// Dollar amounts ($1,200 / -$35.50 / 1.2k USD) and size words (2 contracts, qty 3, size: 4, x3 lots).
const MONEY = /[-+]?\$\s?\d[\d,]*(?:\.\d+)?(?:[kKmM]\b)?|\b\d[\d,]*(?:\.\d+)?\s?(?:usd|dollars?)\b/gi;
const SIZE = /\b(?:qty|quantity|size|contracts?|lots?|position size)\s*[:=]?\s*\d+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s*(?:x\s*)?(?:contracts?|lots?|shares?|micros?)\b|\bx\s?\d+\b/gi;

export function shieldText(text: string): string {
  return text.replace(MONEY, "[hidden]").replace(SIZE, "[hidden]");
}

/** Scrubs every agent-written string in the document. Prices and times stay: they are not dollars-at-risk or size. */
export function shieldDocument(doc: ChartDocument): ChartDocument {
  if (!doc.shield) return doc;
  const layers = { ...doc.layers };
  if (layers.levels) layers.levels = layers.levels.map((l) => ({ ...l, label: shieldText(l.label) }));
  if (layers.shelves) layers.shelves = layers.shelves.map((s) => ({ ...s, label: shieldText(s.label), constituents: s.constituents.map(shieldText) }));
  if (layers.annotations) layers.annotations = layers.annotations.map((a) => ({ ...a, text: shieldText(a.text) }));
  // Partial-exit quantities are size: strip them so no label can show how much was taken off.
  if (layers.positions) {
    layers.positions = layers.positions.map((p) => (p.partial_exits
      ? { ...p, partial_exits: p.partial_exits.map((part) => { const { qty: _q, ...rest } = part; void _q; return rest; }) }
      : p));
  }
  return { ...doc, ...(doc.title ? { title: shieldText(doc.title) } : {}), layers };
}
