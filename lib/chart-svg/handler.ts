// RM-X4: POST /api/v1/charts/render. Read scope (a pure computation, nothing is written) unless `save` is requested, which
// needs write scope. The body is a chart document; bars come only from the archived-candle loader, so the agent can never
// supply OHLC. JSON responses carry the SVG plus the agent's "eyes": telemetry and a render manifest (docs/34 P1-4).
import { agentError, agentOk, statusFor } from "../agent/http.ts";
import type { AgentResponse, RateLimiter } from "../agent/http.ts";
import { defaultCandleLoader } from "../agent/candles.ts";
import type { CandleLoader } from "../agent/candles.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "../agent/server-auth.ts";
import type { AgentServerDeps } from "../agent/server-auth.ts";
import { hasScope } from "../agent/tokens.ts";
import { buildChart } from "./pipeline.ts";
import type { ChartRenderManifest } from "./manifest.ts";
import { splitChartRequest } from "./request.ts";
import { parseChartDocument } from "./document.ts";
import { diffChartDocuments } from "./redraw.ts";
import type { RedrawDiff } from "./redraw.ts";
import type { ChartSaveTarget } from "./request.ts";
import type { ChartLookups } from "./resolve.ts";

const MAX_BODY_BYTES = 64 * 1024;

type AgentCtx = Extract<Awaited<ReturnType<typeof authenticateAgent>>, { ok: true }>["ctx"];
export interface SaveChartInput { userId: string; owner_type: ChartSaveTarget["owner_type"]; owner_id: string; svg: string; manifest: ChartRenderManifest; ctx: AgentCtx }
export type SaveChartResult = { attachment_id: string } | { error: "invalid" | "not_found" | "unavailable"; message: string };

export interface ChartRenderOptions extends ChartLookups {
  /** Tests inject fakes. `null` means the API is off. Omitted: the real clients from the environment. */
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
  loader?: CandleLoader;
  /** Optional rasterizer. The route wires the bundled @resvg/resvg-js one (lib/chart-svg/rasterize.ts); tests inject fakes. With `preview: "png"` the JSON response includes a base64 PNG. */
  rasterize?: (svg: string) => Promise<Uint8Array>;
  /** Stores a rendered chart as an attachment on a record. Wired by the lead; absent means saving is unavailable. */
  saveChart?: (input: SaveChartInput) => Promise<SaveChartResult>;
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
    const refuse = async (code: Parameters<typeof agentError>[0], message: string, headers: Record<string, string> = {}) => {
      await audit(statusFor(code), code);
      return respond(agentError(code, message, headers));
    };

    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return refuse("invalid", "The chart document is too large.");
    let body: unknown;
    try { body = JSON.parse(text); } catch { return refuse("invalid", "The body must be a JSON chart document."); }
    const request = splitChartRequest(body);
    if (!request.ok) return refuse("invalid", request.error);
    if (request.save) {
      if (!hasScope(auth.ctx.scopes, "write")) return refuse("forbidden", "Saving a chart needs a key with write scope.");
      if (!options.saveChart) return refuse("unavailable", "Saving charts is not available on this deployment yet. Render without save.");
    }

    // Agent redraw v1: with a previous drawing, the picture travels with its one-line diff.
    // The diff becomes the title when the caller set none and it fits, so the line is on the
    // picture itself; the full diff rides in the JSON response either way.
    let redraw: RedrawDiff | null = null;
    let rawDocument = request.document;
    if (request.previous) {
      const before = parseChartDocument(request.previous);
      if (!before.ok) return refuse("invalid", `previous: ${before.error}`);
      const now = parseChartDocument(request.document);
      if (now.ok) {
        redraw = diffChartDocuments(before.value, now.value);
        if (!now.value.title && redraw.line.length <= 120) rawDocument = { ...request.document, title: redraw.line };
      }
    }

    const built = await buildChart({
      raw: rawDocument,
      who: { userId: auth.ctx.userId, tokenId: auth.ctx.tokenId, db: auth.ctx.db },
      loader: options.loader ?? defaultCandleLoader(),
      lookups: options,
    });
    if (!built.ok) return refuse(built.code, built.message, built.retryAfterSec ? { "Retry-After": String(built.retryAfterSec) } : {});

    let attachmentId: string | undefined;
    if (request.save && options.saveChart) {
      let saved: SaveChartResult;
      try {
        saved = await options.saveChart({ userId: auth.ctx.userId, ...request.save, svg: built.svg, manifest: built.manifest, ctx: auth.ctx });
      } catch { return refuse("unavailable", "The chart rendered but could not be saved. Try again."); }
      if ("error" in saved) return refuse(saved.error, saved.message);
      attachmentId = saved.attachment_id;
    }
    await audit(200, "ok");
    if (!(req.headers.get("accept") ?? "").includes("application/json")) {
      return new Response(built.svg, { status: 200, headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" } });
    }
    const data: Record<string, unknown> = { svg: built.svg, bars: built.telemetry.bars, telemetry: built.telemetry, manifest: built.manifest };
    if (attachmentId) data.attachment_id = attachmentId;
    if (redraw) data.redraw = redraw;
    if (request.preview === "png") {
      if (options.rasterize) {
        try { data.png_base64 = Buffer.from(await options.rasterize(built.svg)).toString("base64"); } catch { data.preview_unavailable = "The rasterizer failed; use the SVG and telemetry."; }
      } else data.preview_unavailable = "PNG preview is not available on this deployment; use the SVG and telemetry.";
    }
    return respond(agentOk(data));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
