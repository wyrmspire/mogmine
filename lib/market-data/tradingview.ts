// Server only. TradingView alert contract: confirmed 1m bar close with symbol,
// tickerid, bar_open_ms, bar_open_iso, OHLCV, and confirmed=true.
import { createHash, timingSafeEqual } from "node:crypto";
import { equityIndexSessionBounds, isRegularTradingBarInterval, sessionDate } from "../session.ts";
import { calculateMissingRanges } from "./top-up.ts";

export type TradingViewSymbol = "MES=F" | "MNQ=F";
export type TradingViewCoverageSource = "databento" | "tradingview" | "yahoo_finance";
export type TradingViewCoverageStatus = "complete" | "partial" | "missing" | "closed";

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

export interface TradingViewCoverageRow {
  symbol: TradingViewSymbol;
  timeframe: "1m";
  session_date: string;
  expected_bars: number | null;
  received_bars: number;
  missing_ranges: string[];
  status: TradingViewCoverageStatus;
  source: TradingViewCoverageSource;
  updated_at: string;
}

export interface TradingViewSessionSnapshot {
  candleTimestamps: readonly (string | number)[];
  existingCoverage: TradingViewCoverageRow | null;
}

export interface TradingViewCoverageSummary {
  row: TradingViewCoverageRow;
  barCount: number;
  firstTs: string;
  lastTs: string;
  preservedHigherSource: boolean;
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

/** Strip query strings, fragments, and credentials so `?secret=` never reaches logs or errors. */
export function redactTradingViewUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "[redacted-url]";
  try {
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
    const parsed = hasScheme ? new URL(trimmed) : trimmed.startsWith("/") ? new URL(trimmed, "https://localhost") : null;
    if (!parsed) return "[redacted-url]";
    return hasScheme ? `${parsed.origin}${parsed.pathname}` : parsed.pathname;
  } catch {
    return "[redacted-url]";
  }
}

/** Scrub raw webhook secrets, bearer headers, and `?secret=` URLs from diagnostic text. */
export function redactTradingViewSecrets(text: string, secret?: string): string {
  let out = text;
  const trimmed = secret?.trim();
  if (trimmed) {
    out = out.split(trimmed).join("[REDACTED]");
    const encoded = encodeURIComponent(trimmed);
    if (encoded && encoded !== trimmed) out = out.split(encoded).join("[REDACTED]");
  }
  out = out.replace(/(authorization\s*:\s*)?bearer\s+\S+/gi, (_, prefix: string | undefined) => `${prefix ?? ""}Bearer [REDACTED]`);
  out = out.replace(/([?&]secret=)[^&\s"'#]+/gi, "$1[REDACTED]");
  out = out.replace(/https?:\/\/[^\s"'`]+/gi, (match) => (match.includes("?") || match.includes("@") ? redactTradingViewUrl(match) : match));
  return out;
}

function coverageSourceRank(source: string): number {
  return source === "databento" ? 3 : source === "tradingview" ? 2 : source === "yahoo_finance" ? 1 : 0;
}

/** CME session bounds in UTC for a TradingView 1m bar. */
export function tradingViewSessionWindow(bar: Pick<TradingViewBar, "ts">) {
  const date = sessionDate(bar.ts);
  const { open, close } = equityIndexSessionBounds(date);
  return {
    sessionDate: date,
    openMs: open,
    closeMs: close,
    fromIso: new Date(open).toISOString(),
    toIso: new Date(close).toISOString(),
  };
}

/** Expected 1m bar timestamps across the regular CME Globex session. */
export function expectedTradingViewSessionMinutes(symbol: TradingViewSymbol, date: string): number[] {
  const { open, close } = equityIndexSessionBounds(date);
  const ticker = symbol.slice(0, -2);
  const minutes: number[] = [];
  for (let ts = open; ts < close; ts += 60_000) {
    if (isRegularTradingBarInterval(ticker, ts, 60_000)) minutes.push(ts);
  }
  return minutes;
}

/** Reconcile `mogmine_market_coverage` for one confirmed 1m TradingView bar while preserving Databento rows. */
export function computeTradingViewSessionCoverage(
  bar: TradingViewBar,
  snapshot: TradingViewSessionSnapshot,
  now = Date.now(),
): TradingViewCoverageSummary {
  const window = tradingViewSessionWindow(bar);
  const barMs = Date.parse(bar.ts);
  const validMs = new Set<number>();
  if (Number.isFinite(barMs) && barMs >= window.openMs && barMs < window.closeMs && barMs % 60_000 === 0) {
    validMs.add(barMs);
  }
  for (const raw of snapshot.candleTimestamps) {
    const ms = typeof raw === "number" ? raw : Date.parse(raw);
    if (Number.isFinite(ms) && ms >= window.openMs && ms < window.closeMs && ms % 60_000 === 0) {
      validMs.add(ms);
    }
  }
  const received = [...validMs].sort((a, b) => a - b);
  const firstTs = new Date(received[0] ?? barMs).toISOString();
  const lastTs = new Date(received[received.length - 1] ?? barMs).toISOString();
  const existing = snapshot.existingCoverage;
  if (existing && coverageSourceRank(existing.source) > coverageSourceRank("tradingview")) {
    return { row: existing, barCount: existing.received_bars, firstTs, lastTs, preservedHigherSource: true };
  }
  const expected = expectedTradingViewSessionMinutes(bar.symbol, window.sessionDate);
  const missingRanges = calculateMissingRanges(expected, received);
  const row: TradingViewCoverageRow = {
    symbol: bar.symbol,
    timeframe: "1m",
    session_date: window.sessionDate,
    expected_bars: expected.length,
    received_bars: received.length,
    missing_ranges: missingRanges,
    status: missingRanges.length === 0 ? "complete" : "partial",
    source: "tradingview",
    updated_at: new Date(now).toISOString(),
  };
  return { row, barCount: received.length, firstTs, lastTs, preservedHigherSource: false };
}

export interface TradingViewWriter {
  upsertTradingViewBar(bar: TradingViewBar): Promise<void>;
  readSessionCoverageContext?(
    symbol: TradingViewSymbol,
    sessionDate: string,
    bounds: { fromIso: string; toIso: string },
  ): Promise<TradingViewSessionSnapshot>;
  upsertSessionCoverage?(row: TradingViewCoverageRow): Promise<void>;
}

export async function handleTradingViewWebhook(
  request: Request,
  createWriter: () => TradingViewWriter | null,
  secret: string | undefined = process.env.TRADINGVIEW_WEBHOOK_SECRET,
  now = Date.now(),
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  let querySecrets: string[] = [];
  try {
    querySecrets = new URL(request.url).searchParams.getAll("secret");
  } catch {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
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
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400, headers });
  }
  const bar = parseTradingViewBar(payload, now);
  if (!bar) return Response.json({ error: "Invalid confirmed 1m bar payload" }, { status: 400, headers });
  try {
    const writer = createWriter();
    if (!writer) return Response.json({ error: "Market archive is not configured" }, { status: 503, headers });
    await writer.upsertTradingViewBar(bar);
    if (writer.upsertSessionCoverage) {
      const window = tradingViewSessionWindow(bar);
      const snapshot = writer.readSessionCoverageContext
        ? await writer.readSessionCoverageContext(bar.symbol, window.sessionDate, {
          fromIso: window.fromIso,
          toIso: window.toIso,
        })
        : { candleTimestamps: [bar.ts], existingCoverage: null };
      const summary = computeTradingViewSessionCoverage(bar, snapshot, now);
      if (!summary.preservedHigherSource) await writer.upsertSessionCoverage(summary.row);
    }
    return Response.json({ accepted: true, symbol: bar.symbol, ts: bar.ts, source: bar.source }, { status: 200, headers });
  } catch {
    return Response.json({ error: "Market bar could not be stored" }, { status: 500, headers });
  }
}
