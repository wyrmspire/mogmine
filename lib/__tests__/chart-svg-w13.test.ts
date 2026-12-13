// MM-W13 chart lane: viewport-independent indicators, trade_id, canonical level keys, Practice sealing, Shield, eyes
// (telemetry, manifest, PNG hook) and save.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChartDocument } from "../chart-svg/document.ts";
import { computeIndicators, selectWarmup, warmupNeed } from "../chart-svg/indicators.ts";
import { emaSeries, vwapBandsSeries } from "../session-indicators.ts";
import { handleChartRenderRequest } from "../chart-svg/handler.ts";
import { buildRenderManifest } from "../chart-svg/manifest.ts";
import { renderChartSvg } from "../chart-svg/render.ts";
import { sealDocument, shieldText } from "../chart-svg/seal.ts";
import { frameTrade, tradeToPosition } from "../chart-svg/trade.ts";
import { CHARTS_OPENAPI_PATHS } from "../agent/openapi-charts.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import type { AgentLevelsPayload } from "../agent/levels.ts";
import { createRateLimiter } from "../agent/http.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { computeEma200 } from "../ema.ts";
import { computeSessionIndicators } from "../session-indicators.ts";
import { sessionDate } from "../session.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle, TradeRecord } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon", serviceKey: "service", adapter: "supabase" };
const REAL = new YahooFinanceProvider();
const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];

/** Contiguous 5m bars from Sunday 18:00 CT, a seeded walk (no Math.random). */
function longWalk(count: number): Candle[] {
  const start = Date.parse("2026-11-23T00:00:00Z");
  let s = 11;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  let px = 6000;
  return Array.from({ length: count }, (_, i) => {
    const open = px;
    const close = Math.round((open + (rnd() - 0.5) * 5) * 4) / 4;
    px = close;
    return { time: start + i * 300_000, open, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, close, volume: 500 + Math.round(rnd() * 900) };
  });
}

// ---- indicators --------------------------------------------------------------------------------------------------------

test("indicators: the same timestamp gives the same VWAP and EMA at two different windows", () => {
  const all = longWalk(900);
  const layers = { vwap: true, ema: [20, 50] };
  // The longest EMA's look-back (150 bars) lands in a different session for the two windows, so seeds differ and EMAs agree only to
  // within the seed decay; VWAP resets per session and is exact. With a shorter look-back that stays in one session, EMAs are exact too.
  const need = warmupNeed(layers);
  const values = (a: number, b: number) => {
    const visible = all.slice(a, b);
    const prior = all.slice(0, a);
    const warm = selectWarmup(prior, visible[0].time, need);
    assert.ok(warm.complete);
    return { series: computeIndicators(warm.bars, visible, layers, true), visible };
  };
  const wide = values(700, 780);
  const narrow = values(720, 760);
  const t = all[735].time;
  const at = (v: ReturnType<typeof values>, k: "vwap" | number) => {
    const i = v.visible.findIndex((b) => b.time === t);
    return k === "vwap" ? v.series.vwap![i] : v.series.ema.find((e) => e.period === k)!.values[i];
  };
  assert.equal(at(wide, "vwap"), at(narrow, "vwap"));
  assert.ok(Math.abs((at(wide, 20) as number) - (at(narrow, 20) as number)) / 6000 < 1e-5);
  assert.ok(Math.abs((at(wide, 50) as number) - (at(narrow, 50) as number)) / 6000 < 1e-5);
  assert.notEqual(at(narrow, 50), null);
  const short = { ema: [20] };
  const exact = (a: number, b: number) => {
    const visible = all.slice(a, b);
    const warm = selectWarmup(all.slice(0, a), visible[0].time, warmupNeed(short));
    return computeIndicators(warm.bars, visible, short, true).ema[0].values[735 - a];
  };
  assert.equal(exact(700, 780), exact(720, 760));
  // Without warm-up the narrow window would differ (its EMA is still null at that point or seeded differently).
  assert.notEqual(emaSeries(all.slice(720, 760), 50)[15]?.value, at(narrow, 50));
});

test("indicators: warm-up values agree with the canonical EMA-200 and session VWAP modules", () => {
  const all = longWalk(900);
  const ema = computeEma200(all, "5m");
  const last = ema.points.at(-1)!;
  const idx = all.findIndex((b) => b.time === last.time);
  assert.ok(Math.abs(emaSeries(all, 200)[idx]!.value - last.value) < 1e-9);
  const asOf = Date.parse("2026-11-25T15:00:00Z");
  const upTo = all.filter((b) => b.time + 300_000 <= asOf);
  const canonical = computeSessionIndicators(all, { symbol: "MES", timeframe: "5m", asOf, anchor: "globex" })!;
  const mine = vwapBandsSeries(upTo.filter((bar) => sessionDate(bar.time) === sessionDate(asOf)), 300_000).at(-1)!.value;
  assert.ok(Math.abs(canonical.vwap.at(-1)!.value - mine) < 1e-6, `${canonical.vwap.at(-1)!.value} vs ${mine}`);
});

test("indicators: the rendered chart draws the warm-up-seeded EMA from its first visible bar", () => {
  const all = longWalk(900);
  const visible = all.slice(720, 740);
  const docIn = parseChartDocument({ symbol: "MES", timeframe: "5m", from: new Date(visible[0].time).toISOString(), to: new Date(visible.at(-1)!.time + 300_000).toISOString(), width: 800, height: 400, layers: { ema: [30] } });
  assert.ok(docIn.ok);
  const cold = renderChartSvg(docIn.value, visible);
  const warm = renderChartSvg(docIn.value, visible, { warmup: all.slice(576, 720) });
  assert.doesNotMatch(cold, /class="ema" d="M/);
  assert.match(warm, /class="ema" d="M/);
});

// ---- seal and shield ---------------------------------------------------------------------------------------------------

test("seal: nothing after the cursor survives in bars, positions or annotations", () => {
  const parsed = parseChartDocument({ symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 400, layers: {
    positions: [{ side: "long", entry: 5999, exit: 6003, entry_at: "2026-11-23T14:40:00Z", exit_at: "2026-11-23T15:30:00Z" }, { side: "short", entry: 6000, entry_at: "2026-11-23T15:20:00Z" }],
    annotations: [{ at: "2026-11-23T15:10:00Z", price: 6001, text: "later" }],
  } });
  assert.ok(parsed.ok);
  const sealed = sealDocument(parsed.value, BARS, Date.parse("2026-11-23T15:00:00Z"));
  assert.ok(sealed.ok);
  assert.equal(sealed.doc.to, "2026-11-23T15:00:00.000Z");
  assert.equal(sealed.bars.length, 6);
  assert.equal(sealed.doc.layers.positions!.length, 1);
  assert.equal(sealed.doc.layers.positions![0].exit, undefined);
  assert.equal(sealed.doc.layers.annotations!.length, 0);
  assert.equal(sealDocument(parsed.value, BARS, Date.parse("2026-11-23T14:00:00Z")).ok, false);
});

test("shield: dollars and size words are scrubbed, prices and times stay", () => {
  assert.equal(shieldText("Won $1,200 on 3 contracts"), "Won [hidden] on [hidden]");
  assert.equal(shieldText("size: 4, -$35.50"), "[hidden], [hidden]");
  assert.equal(shieldText("Entry 6001.25 at 09:35"), "Entry 6001.25 at 09:35");
});

// ---- trade framing -----------------------------------------------------------------------------------------------------

const TRADE = {
  id: "t1", symbol: "MES", direction: "SHORT", entry_time: "2026-11-23T15:00:00.000Z", exit_time: "2026-11-23T15:20:00.000Z",
  entry_price: 6001, exit_price: 5998, stop_loss_price: 6004, initial_stop_price: 6003, planned_target_price: 5996, quantity: 3,
} as unknown as TradeRecord;

test("trade: position comes from the stored trade (frozen first stop) and framing targets ~4 px per candle", () => {
  const p = tradeToPosition(TRADE);
  assert.deepEqual([p.side, p.entry, p.stop, p.target, p.exit], ["short", 6001, 6003, 5996, 5998]);
  assert.equal("quantity" in p, false);
  const f = frameTrade(TRADE, 1000);
  assert.equal(f.timeframe, "1m");
  const bars = (Date.parse(f.to) - Date.parse(f.from)) / 60_000;
  assert.ok(Math.abs((1000 - 72) / bars - 4) < 0.6, `px/candle ${(1000 - 72) / bars}`);
  assert.ok(Date.parse(f.from) < Date.parse(TRADE.entry_time) && Date.parse(f.to) > Date.parse(TRADE.exit_time!));
});

// ---- route -------------------------------------------------------------------------------------------------------------

function provider(bars: Candle[]): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { return bars.map((b) => ({ ...b })); } };
}
const loaderFor = (bars: Candle[]) => createCandleLoader({ provider: provider(bars), now: () => NOW });

async function harness(scopes = ["read"]) {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const row = { id: "token-1", user_id: OWNER, scopes, revoked_at: null };
  const chain = (run: (f: Record<string, string>) => unknown): AgentQuery => {
    const f: Record<string, string> = {};
    const q = { eq(c: string, v: string) { f[c] = v; return q; }, maybeSingle: () => Promise.resolve(run(f)), then: (a: (v: unknown) => unknown, b?: (e: unknown) => unknown) => Promise.resolve(run(f)).then(a, b) };
    return q as unknown as AgentQuery;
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
const post = (body: unknown, bearer: string) =>
  new Request("https://mogmine.test/api/v1/charts/render", { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: bearer }, body: JSON.stringify(body) });
const BASE = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:30:00Z", to: "2026-11-23T16:10:00Z", width: 800, height: 420 };
async function run(body: unknown, extra: Record<string, unknown> = {}, scopes = ["read"]) {
  const h = await harness(scopes);
  const res = await handleChartRenderRequest(post(body, h.bearer), { deps: h.deps, limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }), loader: loaderFor(BARS), ...extra });
  return { res, json: (await res.json()) as { ok: boolean; data?: Record<string, any>; error?: { message: string } } }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
beforeEach(() => __resetAgentSessionCache());

test("route: trade_id frames automatically, draws the stored position and cites the trade", async () => {
  const { res, json } = await run({ trade_id: "t1", layers: { candles: true } }, { loadTrade: async (id: string) => (id === "t1" ? TRADE : null) });
  assert.equal(res.status, 200);
  assert.match(json.data!.svg, /class="position"/);
  assert.deepEqual(json.data!.manifest.evidence_refs, [{ type: "trades", id: "t1" }]);
  assert.equal(json.data!.manifest.parameters.timeframe, "1m");
  assert.equal((await run({ trade_id: "nope", layers: {} }, { loadTrade: async () => null })).res.status, 404);
});

const PAYLOAD = { computed: [{ key: "pdh_globex", label: "PDH", value: 6001, formed_at: null, coverage: {} }], withheld: [{ key: "onh", label: "ONH", reason: "incomplete", window: "overnight", missing_bars: 3 }] } as unknown as AgentLevelsPayload;

test("route: canonical level keys resolve at the chart's time; agent prices are labelled; unknown keys are 422", async () => {
  const asks: string[] = [];
  const resolveLevels = async (q: { asOfIso: string }) => { asks.push(q.asOfIso); return PAYLOAD; };
  const { res, json } = await run({ ...BASE, layers: { levels: [{ key: "pdh_globex" }, { price: 5997, label: "mine", role: "support" }] } }, { resolveLevels });
  assert.equal(res.status, 200);
  // W14 (docs/35 §5): with no trade, canonical levels resolve at chart end, which is hindsight and labelled.
  assert.match(json.data!.svg, />PDH \(hindsight\)</);
  assert.match(json.data!.svg, /mine \(agent\)/);
  assert.equal(asks[0], "2026-11-23T16:10:00.000Z");
  assert.equal(json.data!.manifest.calculation_versions.levels, "lv-1");
  assert.equal((await run({ ...BASE, layers: { levels: [{ key: "zzz" }] } }, { resolveLevels })).res.status, 422);
  const withheld = await run({ ...BASE, layers: { levels: [{ key: "onh" }] } }, { resolveLevels });
  assert.match(withheld.json.error!.message, /withheld/);
});

test("route: a Practice pass seals bars, scale, levels and hidden text at the cursor", async () => {
  const asks: string[] = [];
  const body = { ...BASE, practice_session_id: "p1", layers: {
    vwap: true,
    levels: [{ key: "pdh_globex" }],
    positions: [{ side: "long", entry: 5999, exit: 6050, entry_at: "2026-11-23T14:40:00Z", exit_at: "2026-11-23T15:30:00Z" }],
    annotations: [{ at: "2026-11-23T15:30:00Z", price: 6001, text: "HINDSIGHT" }],
  } };
  const { res, json } = await run(body, { loadPractice: async () => ({ cursor_time: "2026-11-23T15:00:00Z" }), resolveLevels: async (q: { asOfIso: string }) => { asks.push(q.asOfIso); return PAYLOAD; } });
  assert.equal(res.status, 200);
  const d = json.data!;
  assert.equal(d.bars, 6);
  assert.equal(asks[0], "2026-11-23T15:00:00.000Z");
  assert.doesNotMatch(d.svg, /HINDSIGHT|6050|16:10|2026-11-23T16:10/);
  assert.match(d.svg, /2026-11-23T15:00:00\.000Z/);
  const sealedMax = Math.max(...BARS.slice(0, 6).map((b) => b.high));
  assert.equal(d.telemetry.price_range.core_high, sealedMax);
  assert.ok(d.telemetry.price_range.scale_high < 6010);
  assert.deepEqual(d.manifest.sealed, { practice_session_id: "p1", cursor: "2026-11-23T15:00:00.000Z" });
  assert.equal(d.manifest.data_cutoff, "2026-11-23T15:00:00.000Z");
  assert.doesNotMatch(JSON.stringify(d.manifest), /HINDSIGHT|6050/);
  assert.deepEqual(d.manifest.evidence_refs, [{ type: "practice_sessions", id: "p1" }]);
  // A window that starts after the cursor has nothing to show.
  assert.equal((await run({ ...BASE, from: "2026-11-23T15:30:00Z", practice_session_id: "p1", layers: {} }, { loadPractice: async () => ({ cursor_time: "2026-11-23T15:00:00Z" }) })).res.status, 422);
  assert.equal((await run({ ...BASE, practice_session_id: "px", layers: {} }, { loadPractice: async () => null })).res.status, 404);
});

test("route: shield removes dollars and size from the SVG, manifest and telemetry", async () => {
  const body = { ...BASE, title: "Won $1,200 on 3 contracts", layers: { annotations: [{ at: "2026-11-23T15:00:00Z", price: 6000, text: "size 4 / +$250" }], levels: [{ price: 6001, label: "risk $75", role: "neutral" }] } };
  const plain = await run(body);
  assert.match(JSON.stringify(plain.json.data), /\$1,200/);
  const shielded = await run({ ...body, shield: true });
  const everything = JSON.stringify(shielded.json.data);
  assert.doesNotMatch(everything, /\$\d|contracts|size 4/);
  assert.match(shielded.json.data!.svg, /\[hidden\]/);
  assert.equal(shielded.json.data!.manifest.shield, true);
});

test("route: eyes return svg, bars, telemetry and manifest; off-scale levels become badges; compression is reported", async () => {
  const { json } = await run({ ...BASE, layers: { levels: [{ price: 6500, label: "Far", role: "resistance" }, { price: 5500, label: "Deep", role: "support" }], positions: [{ side: "long", entry: 5999, target: 6040, entry_at: "2026-11-23T15:00:00Z" }] } });
  const d = json.data!;
  assert.deepEqual(Object.keys(d).sort(), ["bars", "manifest", "svg", "telemetry"]);
  assert.ok(d.telemetry.px_per_candle > 0);
  assert.equal(d.telemetry.off_scale_levels.length, 2);
  assert.deepEqual(d.telemetry.off_scale_levels.map((o: { direction: string }) => o.direction).sort(), ["above", "below"]);
  assert.match(d.svg, /class="off-scale above"/);
  assert.match(d.svg, /class="off-scale below"/);
  assert.ok(d.telemetry.price_range.core_share < 0.5);
  assert.ok(d.telemetry.warnings.some((w: { code: string }) => w.code === "compressed"));
  const tidy = await run({ ...BASE, layers: {} });
  assert.ok(tidy.json.data!.telemetry.price_range.core_share >= 0.5);
  assert.deepEqual(tidy.json.data!.telemetry.warnings, []);
});

test("route: manifest re-renders the same SVG; warm-up is reported", async () => {
  const { json } = await run({ ...BASE, layers: { vwap: true, ema: [3], candles: true } });
  const m = json.data!.manifest;
  assert.equal(m.renderer_version, "chart-svg-r2");
  assert.equal(m.data_source.symbol, "MES");
  assert.match(m.bars.digest, /^fnv1a-/);
  assert.equal(m.calculation_versions.vwap, "session-indicators-v1");
  assert.equal(typeof m.warmup.bars, "number");
  const again = renderChartSvg(m.parameters, BARS.filter((b) => b.time >= Date.parse(m.parameters.from) && b.time < Date.parse(m.parameters.to)));
  assert.equal(again, json.data!.svg);
  assert.equal(buildRenderManifest({ doc: m.parameters, bars: BARS, provider: "p", warmup: { bars: 0, complete: true } }).bars.digest, buildRenderManifest({ doc: m.parameters, bars: [...BARS], provider: "p", warmup: { bars: 0, complete: true } }).bars.digest);
});

test("route: PNG preview uses the injected rasterizer, and says so when there is none", async () => {
  const withHook = await run({ ...BASE, preview: "png", layers: {} }, { rasterize: async () => new Uint8Array([137, 80, 78, 71]) });
  assert.equal(withHook.json.data!.png_base64, Buffer.from([137, 80, 78, 71]).toString("base64"));
  const without = await run({ ...BASE, preview: "png", layers: {} });
  assert.equal(without.json.data!.png_base64, undefined);
  assert.match(without.json.data!.preview_unavailable, /not available/);
  assert.equal((await run({ ...BASE, preview: "jpeg", layers: {} })).res.status, 422);
});

test("route: save needs write scope and a wired saver; otherwise it is unavailable", async () => {
  const save = { owner_type: "journal_entries", owner_id: "j1" };
  assert.equal((await run({ ...BASE, layers: {}, save }, {}, ["read"])).res.status, 403);
  assert.equal((await run({ ...BASE, layers: {}, save }, {}, ["read", "write"])).res.status, 503);
  assert.equal((await run({ ...BASE, layers: {}, save: { owner_type: "trades", owner_id: "j1" } }, {}, ["read", "write"])).res.status, 422);
  const seen: unknown[] = [];
  const ok = await run({ ...BASE, layers: {}, save }, { saveChart: async (i: unknown) => { seen.push(i); return { attachment_id: "att-1" }; } }, ["read", "write"]);
  assert.equal(ok.res.status, 200);
  assert.equal(ok.json.data!.attachment_id, "att-1");
  const input = seen[0] as { userId: string; owner_type: string; manifest: { renderer_version: string } };
  assert.deepEqual([input.userId, input.owner_type, input.manifest.renderer_version], [OWNER, "journal_entries", "chart-svg-r2"]);
});

test("openapi: the new request fields and response are documented", () => {
  const post = (CHARTS_OPENAPI_PATHS["/charts/render"] as { post: { requestBody: { content: Record<string, { schema: { properties: Record<string, unknown> } }> } } }).post;
  const props = post.requestBody.content["application/json"].schema.properties;
  for (const key of ["trade_id", "practice_session_id", "shield", "preview", "save"]) assert.ok(key in props, key);
});

// W14 frozen interface: levels_at and truth classes parse; "verified" is server-only.

test("w14 interface: levels_at and truth classes", () => {
  const base = { symbol: "MES", timeframe: "5m", from: "2026-11-23T14:00:00Z", to: "2026-11-23T15:00:00Z", width: 800, height: 400 };
  const ok = parseChartDocument({ ...base, levels_at: "entry", layers: { annotations: [{ at: "2026-11-23T14:10:00Z", price: 6000, text: "x", truth: "hypothetical" }] } });
  assert.equal(ok.ok, true);
  if (ok.ok) { assert.equal(ok.value.levels_at, "entry"); assert.equal(ok.value.layers.annotations?.[0].truth, "hypothetical"); }
  assert.equal(parseChartDocument({ ...base, levels_at: "later", layers: {} }).ok, false);
  assert.equal(parseChartDocument({ ...base, layers: { annotations: [{ at: "2026-11-23T14:10:00Z", price: 6000, text: "x", truth: "verified" }] } }).ok, false);
});
