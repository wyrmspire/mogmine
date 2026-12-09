// Pure parser for TradingView position-alert webhook bodies. Two shapes are understood:
//   (a) a JSON object with explicit fields (ticker, direction, level, price, qty, pnl, time), and
//   (b) TradingView's default position-alert message TEXT, e.g.
//       "SWRD, 1m long position, price hits En at 54. Qty: 196. PnL: 3.38."
// Real pings (verified live 2026-12-09) differ from the documented example: no timeframe token
// ("MES1!, 1 long position, ..."), "Entry" spelled out, exits worded "Stop level" / "Target level",
// and an em-dash PnL before any exit, which reads as null.
// Anything else parses to `unparsed` — the handler still stores the raw body verbatim; nothing is dropped.
// This module never sees the webhook secret: the handler strips a `secret:` token line before parsing.

export type TvLevelHit = "entry" | "target" | "stop" | "unknown";
export type TvDirection = "LONG" | "SHORT";
export type TvSourceFormat = "json" | "tv_text" | "raw";

export interface ParsedPing {
  parseStatus: "parsed" | "unparsed";
  sourceFormat: TvSourceFormat;
  /** The ticker exactly as sent (e.g. "MES1!", "CME_MINI:MES1!", "SWRD"). */
  ticker: string | null;
  /** Canonical MogMine symbol when the ticker is a known micro future ("MES" | "MNQ"), else null. */
  symbol: string | null;
  direction: TvDirection | null;
  levelHit: TvLevelHit;
  price: number | null;
  qty: number | null;
  /** PnL exactly as TradingView reported it (the drawing account's currency units). Never recomputed here. */
  pnl: number | null;
  /** ISO-8601 event time when the body carried one, else null. */
  eventTime: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finite = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/,/g, "").trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const text = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

/** "CME_MINI:MES1!", "MES1!" and "MES=F" all canonicalize to "MES"; only the micros are known. */
export function canonicalSymbol(ticker: string | null): string | null {
  if (!ticker) return null;
  const bare = ticker.split(":").pop()?.trim().toUpperCase() ?? "";
  if (/^MES(=F|1!)?$/.test(bare)) return "MES";
  if (/^MNQ(=F|1!)?$/.test(bare)) return "MNQ";
  return null;
}

function directionOf(value: unknown): TvDirection | null {
  const word = text(value)?.toLowerCase();
  if (word === "long") return "LONG";
  if (word === "short") return "SHORT";
  return null;
}

function levelOf(value: unknown): TvLevelHit {
  const word = text(value)?.toLowerCase().replace(/[\s_-]+/g, " ").trim();
  if (!word) return "unknown";
  if (["entry", "en", "fill", "filled"].includes(word)) return "entry";
  if (["target", "tp", "take profit", "takeprofit", "target level"].includes(word)) return "target";
  if (["stop", "sl", "stop loss", "stoploss", "stop level"].includes(word)) return "stop";
  return "unknown";
}

function eventTimeOf(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const raw = text(value);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function parseJsonPing(value: Record<string, unknown>): ParsedPing {
  const ticker = text(value.ticker) ?? text(value.tickerid) ?? text(value.symbol);
  const direction = directionOf(value.direction) ?? directionOf(value.side) ?? directionOf(value.position);
  const levelHit = levelOf(value.level ?? value.level_hit ?? value.event ?? value.action);
  const price = finite(value.price);
  const qty = finite(value.qty ?? value.quantity);
  const pnl = finite(value.pnl);
  const eventTime = eventTimeOf(value.time ?? value.event_time ?? value.timenow);
  const recognized = direction !== null || levelHit !== "unknown" || price !== null;
  return {
    parseStatus: recognized ? "parsed" : "unparsed",
    sourceFormat: "json",
    ticker,
    symbol: canonicalSymbol(ticker),
    direction,
    levelHit,
    price,
    qty,
    pnl,
    eventTime,
  };
}

// The documented default message: "SWRD, 1m long position, price hits En at 54. Qty: 196. PnL: 3.38."
const TV_TEXT_FULL = /^(.+?),\s*(\S+)\s+(long|short)\s+position,\s*price hits\s+(.+?)\s+at\s+(-?[\d,]+(?:\.\d+)?)\.\s*Qty:\s*(-?[\d,]+(?:\.\d+)?)\.\s*PnL:\s*(-?[\d,]+(?:\.\d+)?)\.?$/i;
// A looser net for near-miss wording: direction + a hits-level + price are enough to be useful.
const TV_TEXT_LOOSE = /(long|short)\s+position.*?hits\s+(.+?)\s+at\s+(-?[\d,]+(?:\.\d+)?)/i;

function parseTextPing(body: string): ParsedPing | null {
  const full = TV_TEXT_FULL.exec(body.trim());
  if (full) {
    const ticker = full[1].trim();
    return {
      parseStatus: "parsed",
      sourceFormat: "tv_text",
      ticker,
      symbol: canonicalSymbol(ticker),
      direction: directionOf(full[3]),
      levelHit: levelOf(full[4]),
      price: finite(full[5]),
      qty: finite(full[6]),
      pnl: finite(full[7]),
      eventTime: null,
    };
  }
  const loose = TV_TEXT_LOOSE.exec(body);
  if (loose) {
    const tickerMatch = /^(.+?),\s*\S+\s+(?:long|short)\s+position/i.exec(body.trim());
    const ticker = tickerMatch ? tickerMatch[1].trim() : null;
    const qtyMatch = /Qty:\s*(-?[\d,]+(?:\.\d+)?)/i.exec(body);
    const pnlMatch = /PnL:\s*(-?[\d,]+(?:\.\d+)?)/i.exec(body);
    return {
      parseStatus: "parsed",
      sourceFormat: "tv_text",
      ticker,
      symbol: canonicalSymbol(ticker),
      direction: directionOf(loose[1]),
      levelHit: levelOf(loose[2]),
      price: finite(loose[3]),
      qty: qtyMatch ? finite(qtyMatch[1]) : null,
      pnl: pnlMatch ? finite(pnlMatch[1]) : null,
      eventTime: null,
    };
  }
  return null;
}

/** Parse one webhook body (already secret-stripped by the handler). Never throws. */
export function parseTvPositionBody(body: string): ParsedPing {
  const trimmed = body.trim();
  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isRecord(value)) return parseJsonPing(value);
    } catch {
      // Not JSON after all: fall through to the text parser.
    }
  }
  const textPing = parseTextPing(body);
  if (textPing) return textPing;
  return {
    parseStatus: "unparsed",
    sourceFormat: "raw",
    ticker: null,
    symbol: null,
    direction: null,
    levelHit: "unknown",
    price: null,
    qty: null,
    pnl: null,
    eventTime: null,
  };
}
