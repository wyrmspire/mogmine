// Server only. TradingView alert contract: confirmed 1m bar close with symbol,
// tickerid, bar_open_ms, bar_open_iso, OHLCV, and confirmed=true.
import { createHash, timingSafeEqual } from "node:crypto";
import { isRegularTradingBarInterval } from "../session.ts";

export type TradingViewSymbol = "MES=F" | "MNQ=F";
export interface TradingViewBar {
  symbol: TradingViewSymbol;
  timeframe: "1m";
  ts: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: "tradingview";
}

const STREAMS = {
  "CME_MINI:MES1!": ["MES=F", "MES1!"],
  "CME_MINI:MNQ1!": ["MNQ=F", "MNQ1!"],
} as const;
const FIELDS = new Set([
  "confirmed", "timeframe", "symbol", "tickerid", "bar_open_ms", "bar_open_iso",
  "open", "high", "low", "close", "volume",
]);
const MAX_BAR_AGE = 15 * 60_000;
const MAX_BODY_BYTES = 4096;

const isFiniteNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function archiveSymbol(ticker: unknown, symbol: unknown): TradingViewSymbol | null {
  if (ticker !== "CME_MINI:MES1!" && ticker !== "CME_MINI:MNQ1!") return null;
  const [canonical, pineSymbol] = STREAMS[ticker];
  return symbol === canonical || symbol === pineSymbol ? canonical : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseTradingViewBar(value: unknown, now = Date.now()): TradingViewBar | null {
  if (!record(value) || value.confirmed !== true || value.timeframe !== "1m") return null;
  if (Object.keys(value).some((key) => !FIELDS.has(key))) return null;
  const symbol = archiveSymbol(value.tickerid, value.symbol);
  if (!symbol) return null;
  const ms = value.bar_open_ms;
  const iso = value.bar_open_iso;
  if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms <= 0 || ms % 60_000 !== 0 || typeof iso !== "string") return null;
  if (ms + 60_000 > now || ms + 60_000 < now - MAX_BAR_AGE) return null;
  if (!isRegularTradingBarInterval(symbol.slice(0, -2), ms, 60_000)) return null;
  const ts = new Date(ms).toISOString();
  if (iso !== ts && iso !== ts.replace(".000Z", "Z")) return null;
  const { open, high, low, close, volume } = value;
  if (!isFiniteNumber(open) || !isFiniteNumber(high) || !isFiniteNumber(low) || !isFiniteNumber(close) || !isFiniteNumber(volume)) return null;
  if (low <= 0 || high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) return null;
  return { symbol, timeframe: "1m", ts, open, high, low, close, volume, source: "tradingview" };
}

export function isAuthorizedTradingView(header: string | null, secret: string | undefined): boolean {
  if (!secret?.trim() || !header) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret.trim()}`));
}

export interface TradingViewWriter {
  upsertTradingViewBar(bar: TradingViewBar): Promise<void>;
}

export async function handleTradingViewWebhook(
  request: Request,
  createWriter: () => TradingViewWriter | null,
  secret: string | undefined = process.env.TRADINGVIEW_WEBHOOK_SECRET,
  now = Date.now(),
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const querySecrets = new URL(request.url).searchParams.getAll("secret");
  const header = request.headers.get("authorization");
  // TradingView's alert setup accepts a URL. The scoped token can also be sent as a bearer.
  const credential = header ?? (querySecrets.length === 1 ? `Bearer ${querySecrets[0]}` : null);
  if ((header && querySecrets.length) || !isAuthorizedTradingView(credential, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const tooLarge = () => Response.json({ error: "Payload too large" }, { status: 413, headers });
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return tooLarge();
  let payload: unknown;
  try {
    const body = await request.text();
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return tooLarge();
    payload = JSON.parse(body);
  }
  catch { return Response.json({ error: "Invalid JSON" }, { status: 400, headers }); }
  const bar = parseTradingViewBar(payload, now);
  if (!bar) return Response.json({ error: "Invalid confirmed 1m bar payload" }, { status: 400, headers });
  try {
    const writer = createWriter();
    if (!writer) return Response.json({ error: "Market archive is not configured" }, { status: 503, headers });
    await writer.upsertTradingViewBar(bar);
    return Response.json({ accepted: true, symbol: bar.symbol, ts: bar.ts, source: bar.source }, { status: 200, headers });
  } catch {
    return Response.json({ error: "Market bar could not be stored" }, { status: 500, headers });
  }
}
