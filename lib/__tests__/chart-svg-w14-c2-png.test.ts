// MM-W14 lane C2: the PNG rasterizer (bundled @resvg/resvg-js + DejaVu fonts) — the same chart document at the same
// geometry as the SVG, so the agent can inspect its own chart as an image (docs/35 §2).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { rasterizeChartSvg } from "../chart-svg/rasterize.ts";
import { handleChartRenderRequest } from "../chart-svg/handler.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { createRateLimiter } from "../agent/http.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];
const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];

function ihdrSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

test("rasterize: a rendered chart becomes a PNG at the SVG's own pixel size", async () => {
  const parsed = parseChartDocument({ symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 400, height: 300, layers: { volume: "pane", vwap: true } });
  assert.ok(parsed.ok);
  const png = await rasterizeChartSvg(renderChartSvg(parsed.value, BARS));
  assert.deepEqual([...png.slice(0, 8)], PNG_MAGIC);
  assert.deepEqual(ihdrSize(png), { width: 400, height: 300 }, "fitTo original: the PNG is the SVG's geometry, not a rescale");
  assert.ok(png.length > 2000, "a real chart raster, not an empty frame");
});

test("rasterize: the same SVG rasterizes byte-identically (bundled fonts, no system fonts)", async () => {
  const parsed = parseChartDocument({ symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420, layers: {} });
  assert.ok(parsed.ok);
  const svg = renderChartSvg(parsed.value, BARS);
  const a = await rasterizeChartSvg(svg);
  const b = await rasterizeChartSvg(svg);
  assert.deepEqual(a, b);
});

// ---- route: preview png with the real rasterizer ------------------------------------------------------------------------

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon", serviceKey: "service", adapter: "supabase" };
const REAL = new YahooFinanceProvider();

function provider(bars: Candle[]): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { return bars.map((b) => ({ ...b })); } };
}

async function harness() {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const row = { id: "token-1", user_id: OWNER, scopes: ["read"], revoked_at: null };
  const chain = (run: (f: Record<string, string>) => unknown): AgentQuery => {
    const f: Record<string, string> = {};
    const q = { eq(c: string, v: string) { f[c] = v; return q; }, maybeSingle: () => Promise.resolve(run(f)), then: (a: (v: unknown) => unknown, b?: (e: unknown) => unknown) => Promise.resolve(run(f)).then(a, b) } as unknown as AgentQuery;
    return q;
  };
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_audit") return { select: () => chain(() => ({ data: null, error: null })), update: () => chain(() => ({ data: null, error: null })), insert: () => Promise.resolve({ error: null }) };
      return { select: () => chain((f) => ({ data: f.token_hash === hash ? row : null, error: null })), update: () => chain(() => ({ data: null, error: null })), insert: () => Promise.resolve({ error: null }) };
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "o@example.test" } }, error: null }), generateLink: async () => ({ data: { properties: { hashed_token: "h" } }, error: null }) } },
  } as unknown as AdminLike;
  const anon = { auth: { verifyOtp: async () => ({ data: { session: { access_token: "a", refresh_token: "r", expires_at: Math.floor(NOW / 1000) + 3600 } }, error: null }), refreshSession: async () => ({ data: { session: null }, error: { message: "none" } }) } } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = { env: ENV, admin, anon, userClient: () => createFakeSupabase(OWNER), now: () => NOW };
  return { deps, bearer: `Bearer ${token}` };
}

beforeEach(() => __resetAgentSessionCache());

test("route: preview png returns a real PNG of the rendered chart", async () => {
  const h = await harness();
  const body = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420, layers: {}, preview: "png" };
  const req = new Request("https://mogmine.test/api/v1/charts/render", { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: h.bearer }, body: JSON.stringify(body) });
  const res = await handleChartRenderRequest(req, { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: createCandleLoader({ provider: provider(BARS), now: () => NOW }), rasterize: rasterizeChartSvg });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { data?: { png_base64?: string; preview_unavailable?: string } };
  assert.equal(json.data!.preview_unavailable, undefined);
  const png = Buffer.from(json.data!.png_base64!, "base64");
  assert.deepEqual([...png.slice(0, 8)], PNG_MAGIC);
  assert.deepEqual(ihdrSize(png), { width: 800, height: 420 });
});
