// Server only. A bounded agent request can ask the archive to fetch market data; it cannot submit prices.
import { runArchiveTopUp, type TopUpStore, type TopUpSummary } from "../market-data/top-up.ts";
import type { YahooFinanceProvider } from "../market-data/yahoo.ts";
import { isIsoTimestamp } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";
import { agentError, agentOk, createRateLimiter } from "./http.ts";
import type { AgentResponse, RateLimiter } from "./http.ts";
import { createTopUpStore } from "../market-data/top-up-store.ts";
import { YahooFinanceProvider as YahooProvider } from "../market-data/yahoo.ts";

const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 10 * DAY_MS;
const LOOKBACK_MS = 29 * DAY_MS;
const writeLimiter = createRateLimiter({ limit: 20, windowMs: 60_000 });

function isWindowTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !isIsoTimestamp(value) || Number(value.slice(11, 13)) > 23) return false;
  const date = value.slice(0, 10);
  return new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);
}

export interface MarketTopUpRequest { symbol: string; timeframe: "1m"; from: string; to: string }
export type MarketTopUpParse = { ok: true; value: MarketTopUpRequest } | { ok: false; message: string };

/** Strict body schema: accepts only bounded market-data coordinates, never prices or candle arrays. */
export function parseMarketTopUpBody(body: unknown, now = Date.now()): MarketTopUpParse {
  if (body === undefined || body === null) body = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, message: "Body must be a JSON object." };
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["symbol", "timeframe", "from", "to", "days"].includes(key))) {
    return { ok: false, message: "Only symbol, timeframe, from, to, and days are accepted." };
  }
  if (value.symbol !== undefined && value.symbol !== "MES" && value.symbol !== "MES=F") {
    return { ok: false, message: "symbol must be MES or MES=F." };
  }
  if (value.timeframe !== undefined && value.timeframe !== "1m") return { ok: false, message: 'timeframe must be "1m".' };
  if (value.from === undefined && value.to === undefined) {
    const days = value.days === undefined ? 5 : value.days;
    if (typeof days !== "number" || !Number.isSafeInteger(days)) return { ok: false, message: "days must be a whole number." };
    const to = Math.floor(now / 60_000) * 60_000;
    const from = to - Math.max(1, Math.min(10, days)) * DAY_MS;
    return { ok: true, value: { symbol: "MES", timeframe: "1m", from: new Date(from).toISOString(), to: new Date(to).toISOString() } };
  }
  if (value.days !== undefined) return { ok: false, message: "Use days or a from/to window." };
  if (!isWindowTimestamp(value.from) || !isWindowTimestamp(value.to)) {
    return { ok: false, message: "from and to must be ISO-8601 timestamps with a zone." };
  }
  const from = Date.parse(value.from);
  const to = Date.parse(value.to);
  if (from % 60_000 !== 0 || to % 60_000 !== 0) return { ok: false, message: "from and to must align to whole minutes." };
  if (from >= to) return { ok: false, message: "from must be before to." };
  if (to > now) return { ok: false, message: "to cannot be in the future." };
  if (to - from > MAX_RANGE_MS) return { ok: false, message: "The requested window cannot exceed 10 days." };
  if (from < now - LOOKBACK_MS) return { ok: false, message: "The requested window must be within Yahoo's 29-day 1m history." };
  return { ok: true, value: { symbol: "MES", timeframe: "1m", from: new Date(from).toISOString(), to: new Date(to).toISOString() } };
}

/** Uses the cron's contract and settlement checks inside the requested window. */
export async function runMarketTopUp(
  store: TopUpStore,
  yahoo: Pick<YahooFinanceProvider, "getTickerCandles"> & Partial<Pick<YahooFinanceProvider, "getTickerCandlesWithReceipt">>,
  request: MarketTopUpRequest,
  now = new Date(),
): Promise<MarketTopUpRequest & TopUpSummary> {
  // When the provider can report attempt receipts, the repair result carries them per chunk;
  // a provider that only returns candles keeps the previous summary shape.
  const withReceipt = yahoo.getTickerCandlesWithReceipt?.bind(yahoo);
  const summary = await runArchiveTopUp(
    store, (ticker, from, to) => yahoo.getTickerCandles(ticker, { timeframe: "1m", from, to }),
    now, { from: Date.parse(request.from), to: Date.parse(request.to) },
    withReceipt ? (ticker, from, to) => withReceipt(ticker, { timeframe: "1m", from, to }) : undefined,
  );
  return { ...request, ...summary };
}

export interface MarketTopUpHandlerOptions {
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
  store?: TopUpStore | null;
  yahoo?: Pick<YahooFinanceProvider, "getTickerCandles">;
  now?: () => number;
}

function respond(response: AgentResponse): Response {
  return Response.json(response.body, { status: response.status, headers: { ...response.headers, "Cache-Control": "no-store" } });
}

/** Authenticates and executes one bounded POST. A POST requires the existing agent write scope. */
export async function handleMarketTopUpRequest(req: Request, options: MarketTopUpHandlerOptions = {}): Promise<Response> {
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) return respond(agentError("unavailable", "The agent API is off on this deployment."));
  const path = new URL(req.url).pathname.slice(0, 300);
  try {
    const auth = await authenticateAgent(req, deps, options.limiter ?? writeLimiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method: "POST", path, status: auth.status, outcome: auth.code, recordType: "market_archive" });
      return respond(auth);
    }
    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method: "POST", path, status, outcome, recordType: "market_archive" });
    const text = await req.text();
    if (new TextEncoder().encode(text).byteLength > 16 * 1024) {
      await audit(413, "invalid");
      return respond({ status: 413, body: { ok: false, error: { code: "invalid", message: "The request body is larger than 16 KB." } }, headers: {} });
    }
    let body: unknown;
    try { body = text.trim() ? JSON.parse(text) : null; } catch {
      await audit(400, "invalid");
      return respond({ status: 400, body: { ok: false, error: { code: "invalid", message: "Body must be valid JSON." } }, headers: {} });
    }
    const now = (options.now ?? deps.now)();
    const parsed = parseMarketTopUpBody(body, now);
    if (!parsed.ok) {
      await audit(422, "invalid");
      return respond(agentError("invalid", parsed.message));
    }
    const store = options.store === undefined ? createTopUpStore() : options.store;
    if (!store) {
      await audit(503, "unavailable");
      return respond(agentError("unavailable", "The market archive is not configured."));
    }
    const yahoo = options.yahoo ?? new YahooProvider();
    try {
      const result = await runMarketTopUp(store, yahoo, parsed.value, new Date(now));
      await audit(200, result.status === "partial" ? "partial" : "ok");
      return respond(agentOk(result));
    } catch {
      await audit(503, "unavailable");
      return respond(agentError("unavailable", "Market top-up failed. Check the market archive job record."));
    }
  } catch {
    return respond(agentError("unavailable", "Market top-up failed. Check the market archive job record."));
  }
}
