import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";
import { agentError, agentOk, createRateLimiter } from "./http.ts";
import type { AgentResponse, RateLimiter } from "./http.ts";
import type { SettlementStore } from "../market-data/settlement-store.ts";
import { createSettlementStore } from "../market-data/settlement-store.ts";
import { isSessionDate } from "./http.ts";

const writeLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
export interface RecordSettlementInput { symbol: "MES" | "MNQ"; session_date: string; price: number }
export type RecordSettlementParse = { ok: true; value: RecordSettlementInput } | { ok: false; message: string };

export function parseRecordSettlementBody(body: unknown): RecordSettlementParse {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, message: "Body must be a JSON object." };
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["symbol", "session_date", "price"].includes(key))) return { ok: false, message: "Only symbol, session_date, and price are accepted." };
  if (value.symbol !== "MES" && value.symbol !== "MNQ") return { ok: false, message: "symbol must be MES or MNQ." };
  if (typeof value.session_date !== "string" || !isSessionDate(value.session_date)) return { ok: false, message: "session_date must be a real date, YYYY-MM-DD." };
  if (typeof value.price !== "number" || !Number.isFinite(value.price) || value.price <= 0 || Math.abs(value.price * 4 - Math.round(value.price * 4)) > 1e-9) return { ok: false, message: "price must be a positive number on the 0.25 tick." };
  return { ok: true, value: { symbol: value.symbol as "MES" | "MNQ", session_date: value.session_date as string, price: value.price as number } };
}

function respond(response: AgentResponse) { return Response.json(response.body, { status: response.status, headers: { ...response.headers, "Cache-Control": "no-store" } }); }

export interface RecordSettlementHandlerOptions { deps?: AgentServerDeps | null; limiter?: RateLimiter; store?: SettlementStore | null; now?: () => number }
export async function handleRecordSettlementRequest(req: Request, options: RecordSettlementHandlerOptions = {}): Promise<Response> {
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) return respond(agentError("unavailable", "The agent API is off on this deployment."));
  const path = new URL(req.url).pathname.slice(0, 300);
  try {
    const auth = await authenticateAgent(req, deps, options.limiter ?? writeLimiter);
    if (!auth.ok) return respond(auth);
    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method: "POST", path, status, outcome, recordType: "market_settlement" });
    const text = await req.text();
    let body: unknown;
    try { body = text.trim() ? JSON.parse(text) : null; } catch { await audit(400, "invalid"); return respond({ status: 400, body: { ok: false, error: { code: "invalid", message: "Body must be valid JSON." } }, headers: {} }); }
    const parsed = parseRecordSettlementBody(body);
    if (!parsed.ok) { await audit(422, "invalid"); return respond(agentError("invalid", parsed.message)); }
    const store = options.store === undefined ? createSettlementStore() : options.store;
    if (!store) { await audit(503, "unavailable"); return respond(agentError("unavailable", "settlement storage is not enabled yet")); }
    try {
      await store.putSettlement({ symbol: `${parsed.value.symbol}=F`, sessionDate: parsed.value.session_date, contract: null, settle: parsed.value.price, source: "trader_stated", statedBy: auth.ctx.userId, publishedAt: new Date((options.now ?? deps.now)()).toISOString() });
    } catch { await audit(503, "unavailable"); return respond(agentError("unavailable", "settlement storage is not enabled yet")); }
    await audit(200, "ok");
    return respond(agentOk({ symbol: parsed.value.symbol, session_date: parsed.value.session_date, price: parsed.value.price, source: "Trader stated settlement" }));
  } catch { return respond(agentError("unavailable", "Could not record settlement.")); }
}
