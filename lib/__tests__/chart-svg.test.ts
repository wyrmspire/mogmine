// RM-X4: chart document validator, deterministic SVG renderer, and POST /api/v1/charts/render (injected deps, fake provider).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import type { ChartDocument } from "../chart-svg/document.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { mergeLevels } from "../chart-svg/layers.ts";
import { esc, fx } from "../chart-svg/geometry.ts";
import { handleChartRenderRequest } from "../chart-svg/handler.ts";
import { CHARTS_OPENAPI_PATHS } from "../agent/openapi-charts.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { createRateLimiter } from "../agent/http.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const FIX = "fixtures/chart-svg";
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const START = Date.parse("2026-11-23T14:30:00Z"); // 08:30 CT
const MIN5 = 300_000;

/** A seeded walk, so fixtures are reproducible without Math.random. */
function walk(count: number, seed = 7): Candle[] {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  let px = 6000;
  return Array.from({ length: count }, (_, i) => {
    const open = px;
    const close = Math.round((open + (rnd() - 0.48) * 6) * 4) / 4;
    const high = Math.max(open, close) + Math.round(rnd() * 8) / 4;
    const low = Math.min(open, close) - Math.round(rnd() * 8) / 4;
    px = close;
    return { time: START + i * MIN5, open, high, low, close, volume: 800 + Math.round(rnd() * 1200) };
  });
}

const BARS = JSON.parse(readFileSync(`${FIX}/bars20.json`, "utf8")) as Candle[];

const BASE = { symbol: "mes", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420, layers: { candles: true, standard: false } };
function doc(layers: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): ChartDocument {
  const parsed = parseChartDocument({ ...BASE, ...extra, layers: { ...BASE.layers, ...layers } });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}
const ALL_LAYERS = {
  volume: "pane", vwap: true, ema: [5, 9],
  levels: [{ price: 6004, label: "PDH", role: "resistance" }, { price: 6004, label: "ADR High", role: "adr" }, { price: 5996, label: "PDL", role: "support" }],
  shelves: [{ low: 5998, high: 6001, label: "Shelf A", constituents: ["VPOC", "Gap fill"] }],
  positions: [{ entry: 5999, stop: 5995, target: 6006, exit: 6003, side: "long", entry_at: "2026-11-23T15:00:00Z", exit_at: "2026-11-23T15:40:00Z" }],
  annotations: [{ at: "2026-11-23T15:20:00Z", price: 6001, text: "Stop hunt <here> & back" }],
};

// ---- validator ---------------------------------------------------------------------------------------------------------

test("document: a minimal document validates and is normalized", () => {
  const parsed = parseChartDocument(BASE);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.symbol, "MES");
    assert.equal(parsed.value.theme, "dark");
    assert.equal(parsed.value.from, "2026-11-23T14:30:00.000Z");
  }
});

test("document: limits are enforced", () => {
  const bad = (patch: Record<string, unknown>) => parseChartDocument({ ...BASE, ...patch }).ok;
  assert.equal(bad({ width: 199 }), false);
  assert.equal(bad({ width: 2401 }), false);
  assert.equal(bad({ height: 119 }), false);
  assert.equal(bad({ height: 1601 }), false);
  assert.equal(bad({ symbol: "XYZ" }), false);
  assert.equal(bad({ timeframe: "1h" }), false);
  assert.equal(bad({ from: BASE.to, to: BASE.from }), false);
  assert.equal(bad({ to: "2026-11-30T14:30:00Z" }), false, "window over 5 days");
  assert.equal(bad({ from: "2026-11-23T14:30:00" }), false, "a time without a zone");
  assert.equal(bad({ theme: "neon" }), false);
  assert.equal(bad({ candles: [] }), false, "unknown top-level field");
  const layers = (l: Record<string, unknown>) => parseChartDocument({ ...BASE, layers: l }).ok;
  const lv = { price: 6000, label: "x", role: "neutral" };
  assert.equal(layers({ levels: Array(50).fill(lv) }), true);
  assert.equal(layers({ levels: Array(51).fill(lv) }), false);
  assert.equal(layers({ levels: [{ ...lv, role: "magic" }] }), false);
  assert.equal(layers({ ema: [1] }), false);
  assert.equal(layers({ ema: [401] }), false);
  assert.equal(layers({ ema: [2, 400] }), true);
  assert.equal(layers({ shelves: [{ low: 6001, high: 6000, label: "s", constituents: [] }] }), false);
  const pos = { entry: 6000, side: "long", entry_at: "2026-11-23T15:00:00Z" };
  assert.equal(layers({ positions: Array(20).fill(pos) }), true);
  assert.equal(layers({ positions: Array(21).fill(pos) }), false);
  assert.equal(layers({ positions: [{ ...pos, exit: 6001 }] }), false, "exit needs exit_at");
  assert.equal(layers({ positions: [{ ...pos, bogus: 1 }] }), true, "extra position fields are dropped, not echoed");
  assert.equal(layers({ volume: "side" }), false);
  assert.equal(layers({ candles: true, rainbow: true }), false);
  assert.equal(parseChartDocument("nope").ok, false);
});

// ---- renderer ----------------------------------------------------------------------------------------------------------

test("render: the same input gives byte-identical output", () => {
  const d = doc(ALL_LAYERS, { title: "Stop study" });
  assert.equal(renderChartSvg(d, BARS), renderChartSvg(structuredClone(d), structuredClone(BARS)));
});

test("render: well-formed SVG with fixed ids and no clock or randomness", () => {
  const svg = renderChartSvg(doc(ALL_LAYERS), BARS);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(svg.endsWith("</svg>"));
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  assert.equal(svg.split("<svg").length, 2);
});

test("render: SVG <desc> accurately states candle and price-scale provenance", () => {
  const svg = renderChartSvg(doc(ALL_LAYERS), BARS);
  assert.ok(svg.includes(
    "<desc>Rendered by MogMine from archived MES 5m candles, 2026-11-23T14:30:00.000Z to 2026-11-23T16:10:00.000Z. Prices and times come from archived candles; the price scale also covers in-document positions, levels and shelves.</desc>",
  ));
  assert.doesNotMatch(svg, /candles only/i);
});

test("render: each layer toggles independently", () => {
  const without = renderChartSvg(doc(), BARS);
  assert.doesNotMatch(without, /class="(volume|vwap|ema|levels|shelves|positions|annotations)/);
  const marks: Record<string, string> = {
    volume: 'class="volume"', vwap: 'class="vwap"', ema: 'class="ema"', levels: 'class="levels"',
    shelves: 'class="shelves"', positions: 'class="positions"', annotations: 'class="annotations"',
  };
  for (const [key, mark] of Object.entries(marks)) {
    const only = renderChartSvg(doc({ [key]: (ALL_LAYERS as Record<string, unknown>)[key] }), BARS);
    assert.ok(only.includes(mark), `${key} adds its group`);
    assert.notEqual(only, without);
    for (const [other, otherMark] of Object.entries(marks)) if (other !== key) assert.ok(!only.includes(otherMark), `${key} alone does not draw ${other}`);
  }
  assert.doesNotMatch(renderChartSvg(doc({ candles: false }), BARS), /class="candles"/);
  assert.notEqual(renderChartSvg(doc({ volume: "overlay" }), BARS), renderChartSvg(doc({ volume: "pane" }), BARS));
  assert.notEqual(renderChartSvg(doc({}, { theme: "light" }), BARS), without);
});

test("render: candles are filled with wicks in the body colour and no body borders", () => {
  // The owner's grammar (2026-12-05): "don't need borders" — the candles'. Bodies are fill
  // only; the wick keeps the body colour. (Zones keep their borders — see the grammar suite.)
  const svg = renderChartSvg(doc(), [
    { time: START, open: 6000, high: 6004, low: 5998, close: 6003, volume: 10 },
    { time: START + MIN5, open: 6003, high: 6004, low: 5996, close: 5997, volume: 10 },
  ]);
  assert.match(svg, /stroke="#22B88F" stroke-width="1.25"\/><rect[^>]*fill="#22B88F"\/>/);
  assert.match(svg, /stroke="#EC5664" stroke-width="1.25"\/><rect[^>]*fill="#EC5664"\/>/);
  assert.doesNotMatch(svg, /<rect[^>]*fill="#(?:22B88F|EC5664)"[^>]*stroke=/, "no candle body carries an outline stroke");
});

test("render: equal-price levels merge into one line with joined names", () => {
  const merged = mergeLevels(ALL_LAYERS.levels as never, "MES");
  assert.equal(merged.length, 2);
  assert.equal(merged[0].names, "PDH / ADR High");
  assert.equal(merged[0].role, "adr");
});

test("render: text is XML-escaped and control characters dropped", () => {
  assert.equal(esc(`<a href="x">&'\u0001</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  const svg = renderChartSvg(doc(ALL_LAYERS, { title: `<script>alert("x")</script> & co` }), BARS);
  assert.ok(!svg.includes("<script>"));
  assert.ok(svg.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co"));
  assert.ok(svg.includes("Stop hunt &lt;here&gt; &amp; back"));
});

test("render: number format is fixed", () => {
  assert.equal(fx(1 / 3), "0.33");
  assert.equal(fx(-0.001), "0");
  assert.equal(fx(12), "12");
  assert.equal(fx(1.005e-7), "0");
});

test("render: no volume hides volume and VWAP; an empty window still renders", () => {
  const flat = BARS.map((b) => ({ ...b, volume: 0 }));
  assert.doesNotMatch(renderChartSvg(doc({ volume: "pane", vwap: true }), flat), /class="(volume|vwap)"/);
  assert.match(renderChartSvg(doc(), []), /no bars/);
});

test("render: golden snapshot of the 20-bar fixture", () => {
  const svg = renderChartSvg(doc(ALL_LAYERS, { title: "Golden: 20 bars, every layer" }), BARS);
  if (UPDATE || !existsSync(`${FIX}/golden.svg`)) writeFileSync(`${FIX}/golden.svg`, svg);
  assert.equal(svg, readFileSync(`${FIX}/golden.svg`, "utf8"));
});

test("render: the example SVG for the owner stays in step", () => {
  const bars = walk(78);
  const example = doc({
    volume: "pane", vwap: true, ema: [9, 21],
    levels: [{ price: 6012, label: "PDH", role: "resistance" }, { price: 5988, label: "PDL", role: "support" }, { price: 6000, label: "RTH Open", role: "neutral" }],
    shelves: [{ low: 6003, high: 6006, label: "Shelf: sellers", constituents: ["PDH rejection", "Gap fill"] }],
    positions: [{ entry: 5996, stop: 5990, target: 6008, exit: 6006, side: "long", entry_at: "2026-11-23T16:30:00Z", exit_at: "2026-11-23T18:30:00Z" }],
    annotations: [{ at: "2026-11-23T16:55:00Z", price: 5989, text: "Stop swept, then reversal" }],
  }, { to: "2026-11-23T21:00:00Z", width: 1100, height: 560, title: "MES 5m: stop below the sweep low" });
  const svg = renderChartSvg(example, bars);
  if (UPDATE || !existsSync(`${FIX}/example.svg`)) writeFileSync(`${FIX}/example.svg`, svg);
  assert.equal(svg, readFileSync(`${FIX}/example.svg`, "utf8"));
});

// ---- route -------------------------------------------------------------------------------------------------------------

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon", serviceKey: "service", adapter: "supabase" };
const REAL = new YahooFinanceProvider();

function provider(bars: Candle[], calls = { count: 0 }): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { calls.count += 1; return bars.map((b) => ({ ...b })); } };
}

async function harness(scopes = ["read"]) {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const audits: Record<string, unknown>[] = [];
  const row = { id: "token-1", user_id: OWNER, scopes, revoked_at: null };
  const chain = (run: (f: Record<string, string>) => unknown): AgentQuery => {
    const f: Record<string, string> = {};
    const q = { eq(c: string, v: string) { f[c] = v; return q; }, maybeSingle: () => Promise.resolve(run(f)), then: (a: (v: unknown) => unknown, b?: (e: unknown) => unknown) => Promise.resolve(run(f)).then(a, b) };
    return q as unknown as AgentQuery;
  };
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_audit") return { select: () => chain(() => ({ data: null, error: null })), update: () => chain(() => ({ data: null, error: null })), insert: (r: Record<string, unknown>) => { audits.push(r); return Promise.resolve({ error: null }); } };
      return { select: () => chain((f) => ({ data: f.token_hash === hash ? row : null, error: null })), update: () => chain(() => ({ data: null, error: null })), insert: () => Promise.resolve({ error: null }) };
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "o@example.test" } }, error: null }), generateLink: async () => ({ data: { properties: { hashed_token: "h" } }, error: null }) } },
  } as unknown as AdminLike;
  const anon = { auth: { verifyOtp: async () => ({ data: { session: { access_token: "a", refresh_token: "r", expires_at: Math.floor(NOW / 1000) + 3600 } }, error: null }), refreshSession: async () => ({ data: { session: null }, error: { message: "none" } }) } } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = { env: ENV, admin, anon, userClient: () => createFakeSupabase(OWNER), now: () => NOW };
  return { deps, audits, bearer: `Bearer ${token}` };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://mogmine.test/api/v1/charts/render", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const loaderFor = (bars: Candle[], calls?: { count: number }) => createCandleLoader({ provider: provider(bars, calls), now: () => NOW });

beforeEach(() => __resetAgentSessionCache());

test("route: off switch, missing key and bad key are refused", async () => {
  assert.equal((await handleChartRenderRequest(post(BASE), { deps: null })).status, 503);
  const h = await harness();
  const none = await handleChartRenderRequest(post(BASE), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS) });
  assert.equal(none.status, 401);
  const wrong = await handleChartRenderRequest(post(BASE, { authorization: "Bearer mmk_nope" }), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS) });
  assert.equal(wrong.status, 401);
});

test("route: a write-only key is refused (read scope is required)", async () => {
  const h = await harness(["write"]);
  const res = await handleChartRenderRequest(post(BASE, { authorization: h.bearer }), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS) });
  assert.equal(res.status, 403);
});

test("route: a read key gets image/svg+xml built from the loader's bars, and the call is audited", async () => {
  const h = await harness();
  const res = await handleChartRenderRequest(post({ ...BASE, layers: ALL_LAYERS }, { authorization: h.bearer }), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^image\/svg\+xml/);
  const svg = await res.text();
  assert.ok(svg.includes('class="candles"'));
  assert.equal(h.audits.at(-1)?.method, "POST");
});

test("route: Accept application/json wraps the SVG in the agent envelope", async () => {
  const h = await harness();
  const res = await handleChartRenderRequest(post(BASE, { authorization: h.bearer, accept: "application/json" }), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS) });
  const body = await res.json() as { ok: boolean; data: { svg: string; bars: number } };
  assert.equal(body.ok, true);
  assert.ok(body.data.svg.startsWith("<svg"));
  assert.equal(body.data.bars, 20);
});

test("route: the agent cannot supply OHLC, and an invalid document is 422 without touching market data", async () => {
  const h = await harness();
  const calls = { count: 0 };
  const opts = { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS, calls) };
  const withBars = await handleChartRenderRequest(post({ ...BASE, candles: [{ open: 1, high: 2, low: 0, close: 1 }] }, { authorization: h.bearer }), opts);
  assert.equal(withBars.status, 422);
  assert.equal((await handleChartRenderRequest(post({ ...BASE, width: 5 }, { authorization: h.bearer }), opts)).status, 422);
  assert.equal((await handleChartRenderRequest(post("{not json", { authorization: h.bearer }), opts)).status, 422);
  assert.equal(calls.count, 0);
});

test("route: a window with no bars is 404", async () => {
  const h = await harness();
  const res = await handleChartRenderRequest(post(BASE, { authorization: h.bearer }), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor([]) });
  assert.equal(res.status, 404);
});

test("openapi: the charts path is a read-scope POST", () => {
  const post = (CHARTS_OPENAPI_PATHS["/charts/render"] as { post: { operationId: string; "x-mogmine-scope": string } }).post;
  assert.equal(post.operationId, "renderChart");
  assert.equal(post["x-mogmine-scope"], "read");
});
