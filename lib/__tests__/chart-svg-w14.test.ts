// MM-W14 lane C1 (docs/35 §2, RM-X3/RM-X4/RM-X7): chart truth. Practice scope inheritance, the symbol guard,
// entry-time canonical levels with hindsight labelling, the deterministic EMA seed, warm-up provenance in the
// manifest — and regression tests for the two production breaks (trade_id -> 500 "Something went wrong";
// practice_session_id -> 422 "no usable cursor"), which shared one root cause: the default lookups in
// resolve.ts read fields off the Stored envelope ({ record, meta }) instead of the record inside it.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeAccount } from "../accounts.ts";
import { createCandleLoader } from "../agent/candles.ts";
import type { AgentLevelsPayload } from "../agent/levels.ts";
import { createRateLimiter } from "../agent/http.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { handleChartRenderRequest } from "../chart-svg/handler.ts";
import { computeIndicators, seedAnchor, selectWarmup, sessionOpenOf, warmupNeed } from "../chart-svg/indicators.ts";
import { buildChart } from "../chart-svg/pipeline.ts";
import { defaultLoadAccountEnv, defaultLoadPractice, defaultLoadTrade } from "../chart-svg/resolve.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import type { SupabaseLike } from "../persistence/supabase-adapter.ts";
import type { Candle, TradeRecord } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";
import type { FakeSupabase } from "./fake-supabase.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon", serviceKey: "service", adapter: "supabase" };
const REAL = new YahooFinanceProvider();
const BARS = JSON.parse(readFileSync("fixtures/chart-svg/bars20.json", "utf8")) as Candle[];

function provider(bars: Candle[]): MarketDataProvider {
  return { name: "yahoo_finance", resolveProviderSymbol: (s: string) => REAL.resolveProviderSymbol(s), supportsTickData: () => false, async getCandles() { return bars.map((b) => ({ ...b })); } };
}
const loaderFor = (bars: Candle[]) => createCandleLoader({ provider: provider(bars), now: () => NOW });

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

// ---- route harness (mirrors chart-svg-w13.test.ts) --------------------------------------------------------------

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

const TRADE = {
  id: "t1", symbol: "MES", direction: "SHORT", entry_time: "2026-11-23T15:00:00.000Z", exit_time: "2026-11-23T15:20:00.000Z",
  entry_price: 6001, exit_price: 5998, stop_loss_price: 6004, initial_stop_price: 6003, planned_target_price: 5996, quantity: 3,
} as unknown as TradeRecord;
const PAYLOAD = { computed: [{ key: "pdh_globex", label: "PDH", value: 6001, formed_at: null, coverage: {} }], withheld: [] } as unknown as AgentLevelsPayload;

// ---- the two production breaks: the default lookups read the record, not the envelope ---------------------------

async function seededJournal(): Promise<{ fake: FakeSupabase; who: { userId: string; db: SupabaseLike } }> {
  const fake = createFakeSupabase(OWNER);
  const commands = createJournalCommands(createSupabaseAdapter({ client: fake, candles: createMemoryCandleStore() }).repositories, OWNER);
  const now = "2026-11-23T13:00:00.000Z";
  const account = (id: string, environment: "trading" | "practice") => ({ ...makeAccount({ id, name: id, starting_balance_cents: 5_000_000, now, r_size_cents: 30_000, environment }), user_id: OWNER });
  assert.ok((await commands.create("accounts", account("acct-eval", "trading"))).ok, "seed eval account");
  assert.ok((await commands.create("accounts", account("acct-replay", "practice"))).ok, "seed practice account");
  assert.ok((await commands.create("trades", {
    id: "t1", symbol: "MES", direction: "SHORT", quantity: 3, status: "closed",
    entry_time: "2026-11-23T15:00:00Z", exit_time: "2026-11-23T15:20:00Z",
    entry_price: 6001, exit_price: 5998, stop_loss_price: 6004, initial_stop_price: 6003,
    initial_stop_set_at: "2026-11-23T14:59:00Z", planned_target_price: 5996, account_id: "acct-eval", playbook_id: "orb-reclaim",
  })).ok, "seed trade");
  assert.ok((await commands.create("practice_sessions", {
    id: "p1", account_id: "acct-replay", title: "Replay pass", market_date: "2026-11-23",
    cursor_time: "2026-11-23T15:00:00.000Z", status: "active", started_at: now, updated_at: now,
  })).ok, "seed practice session");
  return { fake, who: { userId: OWNER, db: fake } };
}

test("breaks: the default lookups return the stored record inside the envelope", async () => {
  const { who } = await seededJournal();
  const trade = await defaultLoadTrade("t1", who);
  assert.equal(trade?.symbol, "MES");
  assert.equal(trade?.entry_time, "2026-11-23T15:00:00Z");
  assert.equal(trade?.entry_price, 6001);
  const pass = await defaultLoadPractice("p1", who);
  assert.equal(pass?.cursor_time, "2026-11-23T15:00:00.000Z");
  assert.equal(pass?.account_id, "acct-replay");
  assert.equal(await defaultLoadAccountEnv("acct-replay", who), "practice");
  assert.equal(await defaultLoadAccountEnv("acct-eval", who), "trading");
});

test("breaks: buildChart renders a stored trade and seals to a stored pass with no injected lookups", async () => {
  const { who } = await seededJournal();
  const byTrade = await buildChart({ raw: { trade_id: "t1", layers: { candles: true } }, who: { ...who, tokenId: "tok" }, loader: loaderFor(BARS), lookups: {} });
  assert.ok(byTrade.ok, "trade_id render must not throw (production: 500)");
  if (byTrade.ok) assert.match(byTrade.svg, /class="position"/);
  const byPass = await buildChart({ raw: { ...BASE, practice_session_id: "p1", layers: {} }, who: { ...who, tokenId: "tok" }, loader: loaderFor(BARS), lookups: {} });
  assert.ok(byPass.ok, "practice_session_id render must not 422 on a valid cursor");
  if (byPass.ok) assert.deepEqual(byPass.manifest.sealed, { practice_session_id: "p1", cursor: "2026-11-23T15:00:00.000Z" });
});

// ---- Practice scope inheritance ----------------------------------------------------------------------------------

const LINKED = { ...TRADE, id: "tp", account_id: "acct-replay", practice_session_id: "p1" } as unknown as TradeRecord;
const PASS = { cursor_time: "2026-11-23T15:30:00.000Z", account_id: "acct-replay" };

test("scope: a trade_id chart inherits the trade's Practice pass and seals to its cursor", async () => {
  const { res, json } = await run({ trade_id: "tp", layers: { candles: true } }, {
    loadTrade: async () => LINKED,
    loadPractice: async () => PASS,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(json.data!.manifest.sealed, { practice_session_id: "p1", cursor: "2026-11-23T15:30:00.000Z" });
  assert.deepEqual(json.data!.manifest.evidence_refs, [{ type: "trades", id: "tp" }, { type: "practice_sessions", id: "p1" }]);
  // An explicit pass that agrees is fine too.
  const explicit = await run({ trade_id: "tp", practice_session_id: "p1", layers: {} }, { loadTrade: async () => LINKED, loadPractice: async () => PASS });
  assert.equal(explicit.res.status, 200);
});

test("scope: an explicitly conflicting practice_session_id is rejected", async () => {
  const { res, json } = await run({ trade_id: "tp", practice_session_id: "p2", layers: {} }, {
    loadTrade: async () => LINKED,
    loadPractice: async () => PASS,
  });
  assert.equal(res.status, 422);
  assert.match(json.error!.message, /does not match the pass this trade belongs to/);
});

test("scope: a pass on a different account than the trade is rejected", async () => {
  const { res, json } = await run({ trade_id: "tp", layers: {} }, {
    loadTrade: async () => LINKED,
    loadPractice: async () => ({ ...PASS, account_id: "acct-other" }),
  });
  assert.equal(res.status, 422);
  assert.match(json.error!.message, /not on this Practice session's account/);
});

test("scope: an unlinked Practice-account trade is refused, an unlinked Trading trade renders unsealed", async () => {
  const unlinked = { ...TRADE, id: "tu", account_id: "acct-replay" } as unknown as TradeRecord;
  const refused = await run({ trade_id: "tu", layers: {} }, {
    loadTrade: async () => unlinked,
    loadAccountEnv: async () => "practice",
  });
  assert.equal(refused.res.status, 422);
  assert.match(refused.json.error!.message, /not linked to a Practice session/);
  const trading = await run({ trade_id: "tu", layers: {} }, {
    loadTrade: async () => unlinked,
    loadAccountEnv: async () => "trading",
  });
  assert.equal(trading.res.status, 200);
  assert.equal(trading.json.data!.manifest.sealed, null);
});

// ---- symbol guard -------------------------------------------------------------------------------------------------

test("symbol: a caller symbol that mismatches the stored trade is rejected; the trade's own symbol is fine", async () => {
  const lookups = { loadTrade: async () => TRADE };
  const bad = await run({ trade_id: "t1", symbol: "MNQ", layers: {} }, lookups);
  assert.equal(bad.res.status, 422);
  assert.match(bad.json.error!.message, /does not match the stored trade's symbol "MES"/);
  assert.equal((await run({ trade_id: "t1", symbol: "MES", layers: {} }, lookups)).res.status, 200);
  assert.equal((await run({ trade_id: "t1", symbol: "mes", layers: {} }, lookups)).res.status, 200);
});

// ---- entry-time levels --------------------------------------------------------------------------------------------

test("levels: with a trade, canonical levels resolve at entry by default and are stamped verified", async () => {
  const asks: string[] = [];
  const { res, json } = await run({ trade_id: "t1", layers: { levels: [{ key: "pdh_globex" }, { price: 5997, label: "mine", role: "support" }] } }, {
    loadTrade: async () => TRADE,
    resolveLevels: async (q: { asOfIso: string }) => { asks.push(q.asOfIso); return PAYLOAD; },
  });
  assert.equal(res.status, 200);
  assert.equal(asks[0], "2026-11-23T15:00:00.000Z", "resolved at the entry instant, not the chart end");
  assert.deepEqual(json.data!.manifest.levels, { mode: "entry", as_of: "2026-11-23T15:00:00.000Z" });
  assert.equal(json.data!.manifest.parameters.levels_at, "entry");
  assert.match(json.data!.svg, />PDH</);
  assert.doesNotMatch(json.data!.svg, /hindsight/);
  const levels = json.data!.manifest.parameters.layers.levels as Array<{ label: string; truth?: string }>;
  assert.equal(levels.find((l) => l.label === "PDH")?.truth, "verified");
  assert.equal(levels.find((l) => l.label === "mine (agent)")?.truth, "annotation");
  const positions = json.data!.manifest.parameters.layers.positions as Array<{ truth?: string }>;
  assert.equal(positions[0].truth, "verified", "the stored trade's position is server-stamped verified");
});

test("levels: chart_end resolution with a trade is labelled hindsight", async () => {
  const asks: string[] = [];
  const { res, json } = await run({ trade_id: "t1", levels_at: "chart_end", layers: { levels: [{ key: "pdh_globex" }] } }, {
    loadTrade: async () => TRADE,
    resolveLevels: async (q: { asOfIso: string }) => { asks.push(q.asOfIso); return PAYLOAD; },
  });
  assert.equal(res.status, 200);
  assert.equal(asks[0], json.data!.manifest.parameters.to, "resolved at the end of the framed window");
  assert.deepEqual(json.data!.manifest.levels, { mode: "chart_end", as_of: json.data!.manifest.parameters.to });
  assert.match(json.data!.svg, />PDH \(hindsight\)</);
});

// ---- EMA seed and warm-up provenance ------------------------------------------------------------------------------

test("ema seed: the anchor depends only on the session, and anchored warm-up makes values exact across windows", () => {
  const all = longWalk(900);
  const layers = { ema: [50] };
  const need = warmupNeed(layers);
  const anchor = seedAnchor(all[700].time, "5m", 50);
  assert.equal(anchor, seedAnchor(all[720].time, "5m", 50), "two windows in one session share the anchor");
  assert.notEqual(anchor, seedAnchor(all[100].time, "5m", 50), "a different session anchors differently");
  assert.equal(sessionOpenOf(anchor), anchor, "the anchor is a session open");
  assert.ok(anchor < sessionOpenOf(all[700].time), "the anchor precedes the window's session");
  const valueAt735 = (from: number, to: number) => {
    const visible = all.slice(from, to);
    const warm = selectWarmup(all.slice(0, from), visible[0].time, need, seedAnchor(visible[0].time, "5m", 50));
    return computeIndicators(warm.bars, visible, layers, false).ema[0].values[735 - from];
  };
  const wide = valueAt735(700, 780);
  assert.notEqual(wide, null);
  assert.equal(wide, valueAt735(720, 760), "same seed, same EMA value at the same bar — exactly");
});

test("manifest: warm-up provenance records the bars, the digest and the seed anchor", async () => {
  const all = longWalk(900);
  const from = new Date(all[720].time).toISOString();
  const to = new Date(all[760].time).toISOString();
  const built = await buildChart({
    raw: { symbol: "MES", timeframe: "5m", from, to, width: 800, height: 420, layers: { ema: [20], candles: true } },
    who: { userId: OWNER, tokenId: "tok", db: createFakeSupabase(OWNER) },
    loader: loaderFor(all),
    lookups: {},
  });
  assert.ok(built.ok);
  if (!built.ok) return;
  const w = built.manifest.warmup;
  assert.ok(w.bars > 0, "warm-up bars were loaded");
  assert.equal(w.from, new Date(all[0].time).toISOString());
  assert.equal(w.to, new Date(all[719].time).toISOString());
  assert.equal(w.seed_anchor, new Date(seedAnchor(all[720].time, "5m", 20)).toISOString());
  assert.equal(w.provider, "yahoo_finance");
  assert.match(w.digest!, /^fnv1a-/);
  assert.equal(built.manifest.levels, null, "no canonical levels were resolved");
});
