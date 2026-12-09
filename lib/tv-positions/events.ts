// The staged-event record for one TradingView position-alert ping, plus its sanitizers.
// A TvPositionEvent is an OBSERVATION, never a trade (MogBridge D-002: hooks carry, never create).
// Rows are written only by the webhook handler (service role) and read back through the records API;
// the sanitizers below are the read/write boundary both adapters share, like every other collection.
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";
import type { TvDirection, TvLevelHit, TvSourceFormat } from "./parse.ts";

export interface TvPositionEvent {
  id: string;
  user_id: string;
  /** Server receipt time (ISO-8601 UTC). The ordering truth for the reducer. */
  received_at: string;
  /** Event time carried by the body when present, else null. */
  event_time: string | null;
  source_format: TvSourceFormat;
  /** The webhook body verbatim — except a `secret:` token line, which the handler strips before storage. */
  raw_body: string;
  /** sha256 hex of `raw_body`; the idempotency key for redeliveries. */
  body_hash: string;
  parse_status: "parsed" | "unparsed";
  ticker: string | null;
  symbol: string | null;
  direction: TvDirection | null;
  level_hit: TvLevelHit;
  price: number | null;
  qty: number | null;
  pnl: number | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const nullableText = (value: unknown): string | null => {
  const trimmed = text(value);
  return trimmed ? trimmed : null;
};
const nullableNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const isoOrNull = (value: unknown): string | null => {
  const raw = text(value);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

const SOURCE_FORMATS: readonly string[] = ["json", "tv_text", "raw"];
const LEVEL_HITS: readonly string[] = ["entry", "target", "stop", "unknown"];

export function sanitizeTvPositionEvent(raw: unknown): TvPositionEvent | null {
  if (!isObject(raw)) return null;
  const id = text(raw.id);
  const receivedAt = isoOrNull(raw.received_at);
  const rawBody = typeof raw.raw_body === "string" ? raw.raw_body : null;
  const bodyHash = text(raw.body_hash);
  if (!id || !receivedAt || rawBody === null || !/^[0-9a-f]{64}$/.test(bodyHash)) return null;
  return {
    id,
    user_id: text(raw.user_id) || DEFAULT_OWNER_USER_ID,
    received_at: receivedAt,
    event_time: isoOrNull(raw.event_time),
    source_format: SOURCE_FORMATS.includes(String(raw.source_format)) ? (raw.source_format as TvSourceFormat) : "raw",
    raw_body: rawBody,
    body_hash: bodyHash,
    parse_status: raw.parse_status === "parsed" ? "parsed" : "unparsed",
    ticker: nullableText(raw.ticker),
    symbol: nullableText(raw.symbol),
    direction: raw.direction === "LONG" || raw.direction === "SHORT" ? raw.direction : null,
    level_hit: LEVEL_HITS.includes(String(raw.level_hit)) ? (raw.level_hit as TvLevelHit) : "unknown",
    price: nullableNumber(raw.price),
    qty: nullableNumber(raw.qty),
    pnl: nullableNumber(raw.pnl),
  };
}

/** Clean records, one per id (the first wins), oldest receipt first. */
export function sanitizeTvPositionEvents(raw: unknown): TvPositionEvent[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: TvPositionEvent[] = [];
  for (const item of raw) {
    const record = sanitizeTvPositionEvent(item);
    if (!record || seen.has(record.id)) continue;
    seen.add(record.id);
    list.push(record);
  }
  return list.sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at));
}
