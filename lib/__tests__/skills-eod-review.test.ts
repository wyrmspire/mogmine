// eodReview@1 through the real handler, with injected fake read-only commands. No network, no database, no owner data.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { equityIndexSessionBounds } from "../session.ts";
import { recentSessions } from "../agent/strategy-lab.ts";
import { handleSkillsRunRequest } from "../agent/strategy-lab-run.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentQuery, AgentServerDeps, AnonAuthLike, AgentEnv, UserDataClient } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { createCandleLoader } from "../agent/candles.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { MarketDataProvider, MarketDataQuery } from "../market-data/types.ts";

const MIN = 60_000;
const NOW = Date.parse("2026-11-25T21:00:00.000Z");
const AT = "2026-11-25T15:00:00.000Z";
const OWNER = "00000000-0000-4000-8000-00000000000b";
const GOOD_ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon-test", serviceKey: "service-test", adapter: "supabase" };
const ACCOUNTS = [
  { id: "acc-live", user_id: OWNER, name: "Live", environment: "trading", r_size_cents: 30_000, archived: false },
  { id: "acc-prac", user_id: OWNER, name: "Practice", environment: "practice", mode: "replay", r_size_cents: 30_000, archived: false },
];
const PASS = {
  id: "pass-1", user_id: OWNER, account_id: "acc-prac", market_date: "2026-11-25", title: "Pass", status: "active",
  cursor_time: "2026-11-25T16:00:00.000Z", started_at: "2026-11-25T14:00:00.000Z", updated_at: "2026-11-25T14:00:00.000Z",
  completed_at: null, trade_ids: [], call_ids: [],
};

function bars() {
  const out = [];
  for (const day of recentSessions("2026-11-25", 12)) {
    const b = equityIndexSessionBounds(day);
    for (let time = b.open; time < b.close; time += MIN) out.push({ time, open: 5900, high: 5901, low: 5899, close: 5900, volume: 100 });
  }
  return out;
}
const BARS = bars();
const provider: MarketDataProvider = {
  name: "yahoo_finance", resolveProviderSymbol: () => "MES=F", supportsTickData: () => false,
  getCandles: async (q: MarketDataQuery) => BARS.filter((b) => b.time >= q.from.getTime() && b.time < q.to.getTime()),
};

function trade(overrides: Record<string, unknown> = {}) {
  return {
    id: "t1", user_id: OWNER, account_id: "acc-live", symbol: "MES", direction: "LONG", quantity: 1, status: "closed",
    entry_price: 6000, exit_price: 6004, entry_time: "2026-11-25T14:30:00Z", exit_time: "2026-11-25T14:50:00Z",
    is_sample: false, practice_session_id: null, r_size_cents: 1000, quick_tags: [], checklist_state: [], sparkline: [],
    partial_exits: [], stop_moves: [], pre_trade_thesis: "SECRET thesis", management_notes: "", note: "SECRET note", post_exit_notes: "", ...overrides,
  };
}

interface Fake { trades?: unknown[]; tradesFail?: boolean; calls: string[] }
function commands(fake: Fake): JournalCommands {
  return {
    read: async (key: string, id: string) => {
      fake.calls.push(`read:${key}`);
      if (key === "trades" && id === "t1") return { ok: true, value: { record: trade({ planned_target_price: 6010, initial_stop_price: 5990, stop_loss_price: 5990 }) } };
      return key === "practice_sessions" && id === PASS.id ? { ok: true, value: { record: PASS } } : { ok: false, error: { code: "not_found", message: "none" } };
    },
    list: async (key: string) => { fake.calls.push(`list:${key}`); return { ok: true, value: key === "accounts" ? ACCOUNTS : [] }; },
    listFiltered: async (key: string) => {
      fake.calls.push(`listFiltered:${key}`);
      return fake.tradesFail ? { ok: false, error: { code: "unavailable", message: "store down" } } : { ok: true, value: fake.trades ?? [] };
    },
    readSingleton: async () => ({ ok: true, value: null }),
  } as unknown as JournalCommands;
}

async function harness() {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const audits: Record<string, unknown>[] = [];
  const chain = (run: (f: Record<string, string>) => unknown): AgentQuery => {
    const filters: Record<string, string> = {};
    const query = {
      eq(column: string, value: string) { filters[column] = value; return query; },
      maybeSingle: () => Promise.resolve(run(filters)),
      then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(run(filters)).then(ok, err),
    };
    return query as unknown as AgentQuery;
  };
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_audit") return { insert: (row: Record<string, unknown>) => { audits.push(row); return Promise.resolve({ error: null }); } };
      return {
        select: () => chain((f) => ({ data: f.token_hash === hash ? { id: "token-1", user_id: OWNER, scopes: ["read"], revoked_at: null } : null, error: null })),
        update: () => chain(() => ({ data: null, error: null })),
      };
    },
    auth: { admin: {
      getUserById: async () => ({ data: { user: { email: "owner@example.test" } }, error: null }),
      generateLink: async () => ({ data: { properties: { hashed_token: "hashed" } }, error: null }),
    } },
  } as unknown as AdminLike;
  const anon = { auth: {
    verifyOtp: async () => ({ data: { session: { access_token: "a", refresh_token: "r", expires_at: Math.floor(NOW / 1000) + 3600 } }, error: null }),
    refreshSession: async () => ({ data: { session: null }, error: { message: "none" } }),
  } } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = { env: GOOD_ENV, admin, anon, userClient: () => ({} as unknown as UserDataClient), now: () => NOW };
  return { deps, audits, bearer: `Bearer ${token}` };
}

type Run = { skill: string; status: string; values?: Record<string, unknown>; notes?: string[]; unavailable?: { detail: string } };
async function post(body: Record<string, unknown>, fake: Fake) {
  const h = await harness();
  const response = await handleSkillsRunRequest(new Request("https://example.test/api/v1/strategy-lab/skills/run", {
    method: "POST", headers: { authorization: h.bearer, "content-type": "application/json" },
    body: JSON.stringify({ symbol: "MES", at: AT, skills: ["eodReview@1"], ...body }),
  }), { deps: h.deps, loader: createCandleLoader({ provider, now: () => NOW }), commands: commands(fake), now: () => NOW });
  const json = await response.json() as { ok: boolean; data?: { results: Run[] }; error?: { code: string } };
  return { response, json, audits: h.audits, run: json.data?.results[0] };
}

beforeEach(() => __resetAgentSessionCache());

test("real trades are summarised, with no look-ahead and no journal text", async () => {
  const fake: Fake = { calls: [], trades: [
    trade(), trade({ id: "open-later", exit_time: "2026-11-25T15:30:00Z" }),
    trade({ id: "future", entry_time: "2026-11-25T15:10:00Z", exit_time: "2026-11-25T15:20:00Z" }),
    trade({ id: "practice", account_id: "acc-prac", practice_session_id: "pass-1" }), trade({ id: "sample", is_sample: true }),
  ] };
  const { response, run, audits } = await post({}, fake);
  assert.equal(response.status, 200);
  assert.equal(run?.status, "ok");
  const v = run!.values!;
  assert.deepEqual([v.sessionState, v.tradesCount, v.closedCount, v.openCount, v.wins, v.totalResultR, v.workspace], ["has-trades", 2, 1, 1, 1, 2, "trading"]);
  assert.equal(v.plannedLevelsCount, null);
  assert.ok(run!.notes?.some((n) => /Bridge levels are unavailable/.test(n)), "missing levels are explained, trades still reported");
  const text = JSON.stringify(run);
  assert.doesNotMatch(text, /future|SECRET/);
  assert.equal("totalNetR" in v, false);
  assert.equal(audits.at(-1)?.outcome, "ok");
  assert.ok(fake.calls.every((c) => c.startsWith("read:") || c.startsWith("list")), "reads only");
});

test("a verified empty session is ok with zero trades", async () => {
  const { run } = await post({}, { calls: [], trades: [] });
  assert.equal(run?.status, "ok");
  assert.deepEqual([run!.values!.sessionState, run!.values!.tradesCount], ["verified-empty", 0]);
});

test("a failed trade read fails the request and is audited, never zero trades", async () => {
  const { response, json, audits } = await post({}, { calls: [], tradesFail: true });
  assert.notEqual(response.status, 200);
  assert.equal(json.ok, false);
  assert.equal(audits.at(-1)?.outcome, "unavailable");
});

test("a practice pass sees only its own trades", async () => {
  const trades = [trade(), trade({ id: "practice", account_id: "acc-prac", practice_session_id: "pass-1" })];
  const { run } = await post({ practice_session_id: "pass-1" }, { calls: [], trades });
  assert.deepEqual([run!.values!.tradesCount, run!.values!.workspace], [1, "practice"]);
  assert.match(String(run!.values!.tradesJson), /practice/);
  assert.doesNotMatch(String(run!.values!.tradesJson), /"t1"/);
});

test("a pass for another market date is refused", async () => {
  const { response } = await post({ at: "2026-11-24T15:00:00.000Z", practice_session_id: "pass-1" }, { calls: [], trades: [] });
  assert.equal(response.status, 422);
});

test("trades are not loaded unless eodReview is requested; trade_id mode gets no context", async () => {
  const fake: Fake = { calls: [], trades: [trade()] };
  await post({ skills: ["sessionClock@1"] }, fake);
  assert.ok(!fake.calls.includes("listFiltered:trades"));
  const idFake: Fake = { calls: [], trades: [trade()] };
  const byId = await post({ skills: ["eodReview@1"], at: undefined, symbol: undefined, trade_id: "t1" }, idFake);
  assert.equal(byId.run?.status, "unavailable");
  assert.match(byId.run?.unavailable?.detail ?? "", /point-in-time request with at/);
  assert.ok(!idFake.calls.includes("listFiltered:trades"));
});
