// RM-X4: POST /api/v1/charts/render. Read scope (a pure computation, nothing is written). The body is a chart document;
// bars come only from the archived-candle loader, so the agent can never supply OHLC.
import { agentError, agentOk } from "../agent/http.ts";
import type { AgentResponse, RateLimiter } from "../agent/http.ts";
import { defaultCandleLoader, loadAgentCandles } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "../agent/server-auth.ts";
import type { AgentServerDeps } from "../agent/server-auth.ts";
import { statusFor } from "../agent/http.ts";
import { parseChartDocument } from "./document.ts";
import { renderChartSvg } from "./render.ts";

const MAX_BODY_BYTES = 64 * 1024;

export interface ChartRenderOptions {
  /** Tests inject fakes. `null` means the API is off. Omitted: the real clients from the environment. */
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
  loader?: CandleLoader;
}

function respond(response: AgentResponse): Response {
  return Response.json(response.body, { status: response.status, headers: { ...response.headers, "Cache-Control": "no-store" } });
}

export async function handleChartRenderRequest(req: Request, options: ChartRenderOptions = {}): Promise<Response> {
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) return respond(agentError("unavailable", "The agent API is off on this deployment."));
  const path = new URL(req.url).pathname.slice(0, 300);
  try {
    // Read scope although it is a POST (same rule as /checks/trade): auth sees a GET-shaped copy; the body is read after auth.
    const readView = new Request(req.url, { method: "GET", headers: req.headers });
    const auth = await authenticateAgent(readView, deps, options.limiter ?? sharedReadLimiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method: "POST", path, status: auth.status, outcome: auth.code });
      return respond(auth);
    }
    const audit = (status: number, outcome: string) => recordAgentUse(deps, auth.ctx, { method: "POST", path, status, outcome });
    const invalid = async (message: string, status = 422) => {
      await audit(status, "invalid");
      return respond(agentError("invalid", message));
    };

    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return invalid("The chart document is too large.");
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return invalid("The body must be a JSON chart document."); }
    const parsed = parseChartDocument(raw);
    if (!parsed.ok) return invalid(parsed.error);
    const doc = parsed.value;

    const loaded = await loadAgentCandles(
      options.loader ?? defaultCandleLoader(),
      { symbol: doc.symbol, timeframe: doc.timeframe, from: Date.parse(doc.from), to: Date.parse(doc.to) },
      auth.ctx.tokenId,
    );
    if (!loaded.ok) {
      await audit(statusFor(loaded.code), loaded.code);
      return respond(agentError(loaded.code, loaded.message, loaded.retryAfterSec ? { "Retry-After": String(loaded.retryAfterSec) } : {}));
    }
    if (loaded.value.bars.length === 0) {
      await audit(404, "not_found");
      return respond(agentError("not_found", "No archived bars in that window. Pick a window with regular trading time."));
    }
    const svg = renderChartSvg(doc, loaded.value.bars);
    await audit(200, "ok");
    if ((req.headers.get("accept") ?? "").includes("application/json")) return respond(agentOk({ svg, bars: loaded.value.bars.length }));
    return new Response(svg, { status: 200, headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" } });
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
