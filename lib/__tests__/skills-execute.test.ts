// MM-W12 K: executing registry skills at a point in time and on a closed trade, with no lookahead.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { executeSkills } from "../strategy-lab/execute.ts";
import type { ExecuteOutcome, TradeEvidence } from "../strategy-lab/execute.ts";
import type { SourceBar } from "../strategy-lab/types.ts";
import { equityIndexSessionBounds } from "../session.ts";
import { recentSessions } from "../agent/strategy-lab.ts";
import { handleSkillsRunRequest, parseSkillsRunBody } from "../agent/strategy-lab-run.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentQuery, AgentServerDeps, AnonAuthLike, AgentEnv, UserDataClient } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { createCandleLoader } from "../agent/candles.ts";
import type { ArchiveCandleReader, CandleLoader } from "../agent/candles.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { MarketDataProvider, MarketDataQuery } from "../market-data/types.ts";
import { SKILLS_RUN_OPENAPI_PATHS } from "../agent/openapi-skills-run.ts";

const MIN = 60_000;
const SESSION = "2026-11-25";
const NOW = Date.parse("2026-11-25T21:00:00.000Z");
const AT = "2026-11-25T14:45:00.000Z"; // 09:45 ET
const AT_MS = Date.parse(AT);
const ENTRY = Date.parse("2026-11-25T14:40:00.000Z");
const EXIT = Date.parse("2026-11-25T15:10:00.000Z");
const OWNER = "00000000-0000-4000-8000-00000000000b";

function barsFor(dates: readonly string[]): SourceBar[] {
  const bars: SourceBar[] = [];
  for (const day of dates) {
    const bounds = equityIndexSessionBounds(day);
    let i = 0;
    for (let time = bounds.open; time < bounds.close; time += MIN) {
      const open = 5900 + (i % 40) * 0.25;
      const close = open + ((i % 3) - 1) * 0.25;
      bars.push({ time, open, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, close, volume: 100 + (i % 7) * 10 });
      i += 1;
    }
  }
  return bars;
}

const DATES = recentSessions(SESSION, 12);
const BARS = barsFor(DATES);
const TRADE: TradeEvidence = { entryMs: ENTRY, exitMs: EXIT, side: "long", stop: 5890, target: 5930 };

function ok(outcome: ExecuteOutcome) {
  assert.ok(outcome.ok, outcome.ok ? "" : outcome.errors.map((e) => e.message).join("; "));
  return outcome.results;
}
function refused(outcome: ExecuteOutcome, why: RegExp) {
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.match(outcome.errors.map((e) => e.message).join("; "), why);
}

test("lookahead: a bar ending after `at` is invisible and the result does not depend on future bars", () => {
  const skills = ["sessionClock@1", "rvol@1", "vwapRelation@1", "contextRanges@1"];
  const upToAt = BARS.filter((b) => b.time + MIN <= AT_MS);
  const withFuture = ok(executeSkills({ skillRefs: skills, bars: BARS, at: AT }));
  const withoutFuture = ok(executeSkills({ skillRefs: skills, bars: upToAt, at: AT }));
  assert.deepEqual(withFuture, withoutFuture);
  for (const run of withFuture) {
    assert.equal(run.inputs.data_cutoff, AT, "the decision bar closes exactly at `at`");
    assert.equal(run.known_at, "bar-close");
  }
  // A bar open at 14:44 closes at 14:45 (visible); the 14:45 bar closes at 14:46 (not).
  const extra: SourceBar = { time: AT_MS, open: 1, high: 9999, low: 1, close: 9999, volume: 1 };
  const polluted = ok(executeSkills({ skillRefs: skills, bars: [...upToAt, extra], at: AT }));
  assert.deepEqual(polluted, withoutFuture);
  assert.ok(withFuture.some((r) => r.status === "ok"), "at least one skill computes");
});

test("determinism: the same input twice gives the same output", () => {
  const input = { skillRefs: ["sessionClock@1", "rvol@1"], bars: BARS, at: AT };
  assert.deepEqual(executeSkills(input), executeSkills(input));
});

test("unknown skill, unversioned ref and undeclared or invalid params are refused with a clear message", () => {
  refused(executeSkills({ skillRefs: ["nope@1"], bars: BARS, at: AT }), /Unknown skill "nope@1"/);
  refused(executeSkills({ skillRefs: ["sessionClock"], bars: BARS, at: AT }), /Unknown skill/);
  refused(executeSkills({ skillRefs: ["sessionClock@1"], params: { "sessionClock@1": { x: 1 } }, bars: BARS, at: AT }), /declares no parameters/);
  refused(executeSkills({ skillRefs: ["rvol@1"], params: { "rvol@1": { bogus: 1 } }, bars: BARS, at: AT }), /Unknown parameter "bogus"/);
  refused(executeSkills({ skillRefs: ["rvol@1"], params: { "rvol@1": { windowMinutes: "ten" } }, bars: BARS, at: AT }), /must be a number/);
  refused(executeSkills({ skillRefs: ["rvol@1"], params: { "rvol@1": { windowMinutes: 1e9 } }, bars: BARS, at: AT }), /at most/);
  refused(executeSkills({ skillRefs: ["rvol@1"], params: { "sessionClock@1": {} }, bars: BARS, at: AT }), /not in skills/);
  refused(executeSkills({ skillRefs: [], bars: BARS, at: AT }), /at least one/);
  refused(executeSkills({ skillRefs: ["rvol@1"], symbol: "NQ", bars: BARS, at: AT }), /MES/);
  refused(executeSkills({ skillRefs: ["rvol@1"], timeframe: "5m", bars: BARS, at: AT }), /1m/);
  refused(executeSkills({ skillRefs: ["rvol@1"], bars: BARS, at: "yesterday" }), /ISO/);
});

test("valid params are accepted and recorded", () => {
  const [run] = ok(executeSkills({ skillRefs: ["rvol@1"], params: { "rvol@1": { windowMinutes: 15 } }, bars: BARS, at: AT }));
  assert.equal(run.params.windowMinutes, 15);
});

test("a measure skill without a trade is refused and says why", () => {
  refused(executeSkills({ skillRefs: ["forwardReturn@1"], bars: BARS, at: AT }), /after-entry measure.*closed trade/);
});

test("measure with a trade: runs, is marked hindsight, and sees bars only up to the exit", () => {
  const [run] = ok(executeSkills({ skillRefs: ["forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 10 } }, bars: BARS, at: AT, trade: TRADE, rSizeUsd: 300 }));
  assert.equal(run.status, "ok");
  assert.equal(run.known_at, "after-entry");
  assert.match(run.hindsight ?? "", /hindsight/);
  assert.equal(run.params.side, "long", "side defaults from the trade");
  assert.equal(run.inputs.data_cutoff, new Date(EXIT).toISOString());
  const early = ok(executeSkills({ skillRefs: ["forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 60 } }, bars: BARS, at: AT, trade: TRADE }))[0];
  assert.equal(early.values?.points, null, "a bar after the exit is not read");
  const noFuture = ok(executeSkills({ skillRefs: ["forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 10 } }, bars: BARS.filter((b) => b.time + MIN <= EXIT), at: AT, trade: TRADE }))[0];
  assert.deepEqual(noFuture, run);
});

test("feature skills on a trade see only bars closed by the entry, whatever the exit", () => {
  const withTrade = ok(executeSkills({ skillRefs: ["sessionClock@1"], bars: BARS, at: AT, trade: TRADE }))[0];
  const point = ok(executeSkills({ skillRefs: ["sessionClock@1"], bars: BARS, at: new Date(ENTRY).toISOString() }))[0];
  assert.deepEqual(withTrade, point);
  assert.equal(withTrade.inputs.data_cutoff, new Date(ENTRY).toISOString());
});

test("no bars, or a stale last bar, is unavailable rather than guessed", () => {
  const [empty] = ok(executeSkills({ skillRefs: ["sessionClock@1"], bars: [], at: AT }));
  assert.equal(empty.status, "unavailable");
  assert.equal(empty.inputs.data_cutoff, null);
  const stale = ok(executeSkills({ skillRefs: ["sessionClock@1"], bars: BARS.filter((b) => b.time + MIN <= AT_MS - 30 * MIN), at: AT }))[0];
  assert.equal(stale.status, "unavailable");
  assert.equal(stale.unavailable?.reason, "coverage");
});

test("parse: shapes, trade_id exclusivity, future at", () => {
  assert.equal(parseSkillsRunBody({ symbol: "MES", at: AT, skills: ["rvol@1"] }, NOW).ok, true);
  assert.equal(parseSkillsRunBody({ trade_id: "t1", skills: ["rvol@1"] }, NOW).ok, true);
  assert.equal(parseSkillsRunBody({ trade_id: "t1", at: AT, skills: ["rvol@1"] }, NOW).ok, false);
  assert.equal(parseSkillsRunBody({ symbol: "MES", at: "2026-11-26T14:45:00Z", skills: ["rvol@1"] }, NOW).ok, false);
  assert.equal(parseSkillsRunBody({ symbol: "MES", at: AT, skills: [] }, NOW).ok, false);
  assert.equal(parseSkillsRunBody({ symbol: "MES", at: AT, skills: ["rvol@1"], params: [] }, NOW).ok, false);
});

test("openapi fragment declares the read-scope POST", () => {
  const op = (SKILLS_RUN_OPENAPI_PATHS["/strategy-lab/skills/run"] as { post: Record<string, unknown> }).post;
  assert.equal(op["x-mogmine-scope"], "read");
});

// ---- HTTP: trade_id through a fake command layer -------------------------------------------------------------------------

const GOOD_ENV: AgentEnv = { url: "https://example.supabase.test", anonKey: "anon-test", serviceKey: "service-test", adapter: "supabase" };

async function harness(scopes: string[]) {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const audits: Record<string, unknown>[] = [];
  const keyRow = { id: "token-1", user_id: OWNER, scopes, revoked_at: null };
  const chain = (run: (f: Record<string, string>) => unknown): AgentQuery => {
    const filters: Record<string, string> = {};
    const query = {
      eq(column: string, value: string) { filters[column] = value; return query; },
      maybeSingle: () => Promise.resolve(run(filters)),
      then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => Promise.resolve(run(filters)).then(onOk, onErr),
    };
    return query as unknown as AgentQuery;
  };
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_audit") return { insert: (row: Record<string, unknown>) => { audits.push(row); return Promise.resolve({ error: null }); } };
      return {
        select: () => chain((f) => ({ data: f.token_hash === hash ? keyRow : null, error: null })),
        update: () => chain(() => ({ data: null, error: null })),
      };
    },
    auth: { admin: {
      getUserById: async () => ({ data: { user: { email: "owner@example.test" } }, error: null }),
      generateLink: async () => ({ data: { properties: { hashed_token: "hashed" } }, error: null }),
    } },
  } as unknown as AdminLike;
  const anon = {
    auth: {
      verifyOtp: async () => ({ data: { session: { access_token: "a", refresh_token: "r", expires_at: Math.floor(NOW / 1000) + 3600 } }, error: null }),
      refreshSession: async () => ({ data: { session: null }, error: { message: "none" } }),
    },
  } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = { env: GOOD_ENV, admin, anon, userClient: () => ({} as unknown as UserDataClient), now: () => NOW };
  return { deps, audits, bearer: `Bearer ${token}` };
}

function provider(): MarketDataProvider {
  return {
    name: "yahoo_finance", resolveProviderSymbol: () => "MES=F", supportsTickData: () => false,
    getCandles: async (q: MarketDataQuery) => BARS.filter((b) => b.time >= q.from.getTime() && b.time < q.to.getTime())
      .map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 })),
  };
}

function trade(overrides: Record<string, unknown> = {}) {
  return {
    id: "t1", account_id: null, symbol: "MES", direction: "LONG", status: "closed",
    entry_time: new Date(ENTRY).toISOString(), exit_time: new Date(EXIT).toISOString(),
    initial_stop_price: 5890, stop_loss_price: 5890, planned_target_price: 5930, ...overrides,
  };
}

function commandsWith(record: unknown, reads: string[] = []): JournalCommands {
  return {
    read: async (key: string, id: string) => {
      reads.push(`${key}:${id}`);
      return record ? { ok: true, value: { record } } : { ok: false, error: { code: "not_found", message: "No such trade." } };
    },
    list: async () => ({ ok: true, value: [] }),
    readSingleton: async () => ({ ok: true, value: null }),
  } as unknown as JournalCommands;
}

async function post(scopes: string[], body: unknown, commands: JournalCommands) {
  const h = await harness(scopes);
  const response = await handleSkillsRunRequest(new Request("https://example.test/api/v1/strategy-lab/skills/run", {
    method: "POST", headers: { authorization: h.bearer, "content-type": "application/json" }, body: JSON.stringify(body),
  }), { deps: h.deps, loader: createCandleLoader({ provider: provider(), now: () => NOW }), commands, now: () => NOW });
  return { response, audits: h.audits, json: await response.json() as { ok: boolean; data?: { results: { skill: string; status: string; known_at: string; params: Record<string, unknown>; inputs: { data_cutoff: string } }[]; trade_id?: string; at: string }; error?: { code: string; message: string } } };
}

beforeEach(() => __resetAgentSessionCache());

test("HTTP: trade_id loads the trade through the command layer and uses its entry as `at`", async () => {
  const reads: string[] = [];
  const { response, json, audits } = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1", "forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 10 } } }, commandsWith(trade(), reads));
  assert.equal(response.status, 200);
  assert.deepEqual(reads, ["trades:t1"]);
  assert.equal(json.data?.trade_id, "t1");
  assert.equal(json.data?.at, new Date(ENTRY).toISOString());
  const [clock, forward] = json.data!.results;
  assert.equal(clock.inputs.data_cutoff, new Date(ENTRY).toISOString());
  assert.equal(forward.known_at, "after-entry");
  assert.equal(forward.status, "ok");
  assert.equal(audits.at(-1)?.outcome, "ok");
});

test("HTTP: point-in-time works for feature skills, refuses measures, and a write-only key is forbidden", async () => {
  const body = { symbol: "MES", at: AT, skills: ["sessionClock@1"] };
  const good = await post(["read"], body, commandsWith(null));
  assert.equal(good.response.status, 200);
  assert.equal(good.json.data?.results[0].inputs.data_cutoff, AT);
  const measure = await post(["read"], { ...body, skills: ["bracketOutcome@1"] }, commandsWith(null));
  assert.equal(measure.response.status, 422);
  assert.match(measure.json.error?.message ?? "", /closed trade/);
  assert.equal((await post(["write"], body, commandsWith(null))).response.status, 403);
});

test("HTTP: open, foreign-symbol and missing trades are refused", async () => {
  assert.equal((await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsWith(trade({ status: "open", exit_time: null })))).response.status, 422);
  assert.equal((await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsWith(trade({ symbol: "NQ" })))).response.status, 422);
  assert.equal((await post(["read"], { trade_id: "zz", skills: ["sessionClock@1"] }, commandsWith(null))).response.status, 404);
  assert.equal((await post(["read"], { trade_id: "t1", skills: ["nope@1"] }, commandsWith(trade()))).response.status, 422);
});

// ---- W13: practice cursor and frozen R basis ----------------------------------------------------------------------------

function commandsPass(tradeRecord: unknown, cursor: string, extra: { pass?: Record<string, unknown>; seen?: string[] } = {}): JournalCommands {
  const pass = { id: "p1", account_id: null, cursor_time: cursor, ...extra.pass };
  return {
    read: async (key: string) => {
      extra.seen?.push(key);
      if (key === "practice_sessions") return { ok: true, value: { record: pass } };
      return tradeRecord ? { ok: true, value: { record: tradeRecord } } : { ok: false, error: { code: "not_found", message: "No such trade." } };
    },
    list: async () => ({ ok: true, value: [] }),
    readSingleton: async () => ({ ok: true, value: null }),
  } as unknown as JournalCommands;
}

test("HTTP: practice_session_id rejects `at` after the replay cursor", async () => {
  const cursor = "2026-11-25T14:30:00.000Z";
  const r = await post(["read"], { symbol: "MES", at: AT, skills: ["sessionClock@1"], practice_session_id: "p1" }, commandsPass(null, cursor));
  assert.equal(r.response.status, 422);
  assert.match(r.json.error?.message ?? "", /replay cursor/);
});

test("HTTP: cursor clamps loaded bars; data_cutoff never passes it", async () => {
  const cursor = "2026-11-25T14:50:00.000Z";
  const r = await post(["read"], { symbol: "MES", at: cursor, skills: ["sessionClock@1"], practice_session_id: "p1" }, commandsPass(null, cursor));
  assert.equal(r.response.status, 200);
  assert.equal(r.json.data?.results[0].inputs.data_cutoff, cursor);
  assert.equal((r.json.data as Record<string, unknown>).replay_cursor, cursor);
});

test("HTTP: a trade linked to a pass uses its cursor; measures past the cursor are refused", async () => {
  const linked = trade({ practice_session_id: "p1" });
  const seen: string[] = [];
  const featureOnly = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsPass(linked, "2026-11-25T14:41:00.000Z", { seen }));
  assert.equal(featureOnly.response.status, 200);
  assert.ok(seen.includes("practice_sessions"));
  const measure = await post(["read"], { trade_id: "t1", skills: ["forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 10 } } }, commandsPass(linked, "2026-11-25T14:41:00.000Z"));
  assert.equal(measure.response.status, 422);
  assert.match(measure.json.error?.message ?? "", /cursor/);
  const early = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsPass(linked, "2026-11-25T14:30:00.000Z"));
  assert.equal(early.response.status, 422);
  const mismatch = await post(["read"], { trade_id: "t1", practice_session_id: "other", skills: ["sessionClock@1"] }, commandsPass(linked, "2026-11-25T15:00:00.000Z"));
  assert.equal(mismatch.response.status, 422);
});

test("HTTP: frozen r_size_cents and r_basis flag", async () => {
  type Data = { r_basis: string; r_size_usd: number; trade_frozen: { r_size_cents: number | null; risk_cents: number | null } };
  const frozen = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsWith(trade({ r_size_cents: 12_500, risk_cents: 6_250 })));
  const fd = frozen.json.data as unknown as Data;
  assert.equal(fd.r_basis, "trade");
  assert.equal(fd.r_size_usd, 125);
  assert.equal(fd.trade_frozen.risk_cents, 6_250);
  const fallback = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1"] }, commandsWith(trade()));
  const bd = fallback.json.data as unknown as Data;
  assert.equal(bd.r_basis, "preferences");
  assert.equal(bd.r_size_usd, 300);
});

test("trade mode: a bracket that outlives the trade is coverage with a precise detail, not a load failure", () => {
  // TRADE is long, stop 5890 / target 5930; the synthetic bars range ~5900-5910, so neither is touched
  // before the exit, and the default 60-minute hold runs past the 30-minute trade. The measure series
  // ends at the exit by design, so the honest report is that the hold outlived the loaded bars.
  const [run] = ok(executeSkills({ skillRefs: ["bracketOutcome@1"], bars: BARS, at: AT, trade: TRADE, rSizeUsd: 300 }));
  assert.equal(run.status, "unavailable");
  assert.equal(run.unavailable?.reason, "coverage");
  assert.doesNotMatch(run.unavailable?.detail ?? "", /are not loaded/);
  assert.match(run.unavailable?.detail ?? "", /end before the hold/);
});

test("trade mode: structureStop defaults its side from the trade (a short gets a stop above entry)", () => {
  const short: TradeEvidence = { entryMs: ENTRY, exitMs: EXIT, side: "short", stop: 5915, target: 5895 };
  const [run] = ok(executeSkills({ skillRefs: ["structureStop@1"], bars: BARS, at: AT, trade: short, rSizeUsd: 300 }));
  assert.equal(run.status, "ok");
  assert.equal(run.params.side, "short", "side is filled from the trade and echoed in the run params");
  // Expected: highest high of the 15-bar lookback ending at the decision bar, plus the default 2 ticks.
  const closed = BARS.filter((b) => b.time + MIN <= ENTRY);
  const decision = closed[closed.length - 1];
  const windowStart = decision.time - 14 * MIN;
  const extreme = Math.max(...closed.filter((b) => b.time >= windowStart).map((b) => b.high));
  assert.equal(run.values?.stopPrice, extreme + 0.5);
  assert.ok((run.values?.stopPrice as number) > decision.close, "a short's stop sits above the entry close");
});

test("trade mode: a caller's explicit side still wins over the trade default", () => {
  const short: TradeEvidence = { entryMs: ENTRY, exitMs: EXIT, side: "short", stop: 5915, target: 5895 };
  const [run] = ok(executeSkills({
    skillRefs: ["structureStop@1"], params: { "structureStop@1": { side: "long" } },
    bars: BARS, at: AT, trade: short, rSizeUsd: 300,
  }));
  assert.equal(run.status, "ok");
  assert.equal(run.params.side, "long");
});

// ---- W16 a-bracket: target fallback order and missing-target refusal ----------------------------------------------------

test("HTTP: bracketOutcome falls back to target_price (then partial_targets) in the same order as charts", async () => {
  // Legacy agent-written short trade: planned_target_price is null, target lives in target_price.
  const legacyShort = trade({
    direction: "SHORT", initial_stop_price: 5915, stop_loss_price: 5915,
    planned_target_price: null, target_price: 5895,
  });
  const fromLegacy = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(legacyShort));
  assert.equal(fromLegacy.response.status, 200);
  assert.equal(fromLegacy.json.data?.results[0].params.target, 5895);

  // planned_target_price wins when both are set.
  const both = trade({
    direction: "SHORT", initial_stop_price: 5915, stop_loss_price: 5915,
    planned_target_price: 5894, target_price: 5895,
  });
  const fromPlanned = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(both));
  assert.equal(fromPlanned.response.status, 200);
  assert.equal(fromPlanned.json.data?.results[0].params.target, 5894);

  // First partial target stands in when neither planned_target_price nor target_price is set.
  const partialOnly = trade({
    direction: "SHORT", initial_stop_price: 5915, stop_loss_price: 5915,
    planned_target_price: null, partial_targets: [{ price: 5896, qty: 1 }],
  });
  const fromPartial = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(partialOnly));
  assert.equal(fromPartial.response.status, 200);
  assert.equal(fromPartial.json.data?.results[0].params.target, 5896);
});

test("HTTP: bracketOutcome refuses 422 invalid when a trade has no target instead of falling back to 0", async () => {
  const shortNoTarget = trade({
    direction: "SHORT", initial_stop_price: 5915, stop_loss_price: 5915, planned_target_price: null,
  });
  const shortRes = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(shortNoTarget));
  assert.equal(shortRes.response.status, 422);
  assert.equal(shortRes.json.error?.code, "invalid");
  assert.match(shortRes.json.error?.message ?? "", /target/i);
  assert.equal(shortRes.audits.at(-1)?.outcome, "invalid");

  const longNoTarget = trade({ planned_target_price: null });
  const longRes = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(longNoTarget));
  assert.equal(longRes.response.status, 422);
  assert.equal(longRes.json.error?.code, "invalid");
  assert.match(longRes.json.error?.message ?? "", /target/i);

  // Zero target (on trade or explicit param) is also refused, never treated as a short target.
  const zeroTrade = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"] }, commandsWith(trade({ direction: "SHORT", planned_target_price: 0 })));
  assert.equal(zeroTrade.response.status, 422);
  assert.equal(zeroTrade.json.error?.code, "invalid");

  const zeroParam = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"], params: { "bracketOutcome@1": { target: 0 } } }, commandsWith(shortNoTarget));
  assert.equal(zeroParam.response.status, 422);
  assert.equal(zeroParam.json.error?.code, "invalid");

  // Explicit positive param target still works on a targetless trade, and non-bracket skills are unaffected.
  const explicit = await post(["read"], { trade_id: "t1", skills: ["bracketOutcome@1"], params: { "bracketOutcome@1": { target: 5895 } } }, commandsWith(shortNoTarget));
  assert.equal(explicit.response.status, 200);
  assert.equal(explicit.json.data?.results[0].params.target, 5895);

  const nonBracket = await post(["read"], { trade_id: "t1", skills: ["sessionClock@1", "forwardReturn@1"], params: { "forwardReturn@1": { forwardMinutes: 10 } } }, commandsWith(shortNoTarget));
  assert.equal(nonBracket.response.status, 200);
});

test("trade mode: direct executeSkills with null target refuses bracketOutcome instead of defaulting to 0", () => {
  const shortNoTarget: TradeEvidence = { entryMs: ENTRY, exitMs: EXIT, side: "short", stop: 5915, target: null };
  const [run] = ok(executeSkills({ skillRefs: ["bracketOutcome@1"], bars: BARS, at: AT, trade: shortNoTarget, rSizeUsd: 300 }));
  assert.equal(run.status, "unavailable");
  assert.equal(run.unavailable?.reason, "bad-params");
  assert.match(run.unavailable?.detail ?? "", /target/i);
});

// ---- W19: skills-run provenance names the providers that actually supplied the bars --------------------------------

function archiveReader(mode: "all" | "partial-last-session"): ArchiveCandleReader {
  return async (query) => {
    const from = query.from.getTime();
    const to = query.to.getTime();
    let candles = BARS.filter((b) => b.time >= from && b.time < to);
    if (mode === "partial-last-session" && from >= equityIndexSessionBounds(SESSION).open) {
      // The trade's own session is archived only up to the entry; the tail must come from upstream.
      candles = candles.filter((b) => b.time < ENTRY);
    }
    if (candles.length === 0) return null;
    return {
      candles: candles.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 })),
      sources: ["databento"],
      sourceLabel: "Databento Archive",
      providerName: "databento_archive",
    };
  };
}

async function postWithLoader(scopes: string[], body: unknown, commands: JournalCommands, loader: CandleLoader) {
  const h = await harness(scopes);
  const response = await handleSkillsRunRequest(new Request("https://example.test/api/v1/strategy-lab/skills/run", {
    method: "POST", headers: { authorization: h.bearer, "content-type": "application/json" }, body: JSON.stringify(body),
  }), { deps: h.deps, loader, commands, now: () => NOW });
  const json = await response.json() as { ok: boolean; data?: { provenance?: { provider: string } }; error?: { code: string; message: string } };
  return { response, json };
}

test("HTTP W19: skills-run provenance reports the actual providers (upstream-only, archive-only, mixed)", async () => {
  const body = { trade_id: "t1", skills: ["sessionClock@1"] };
  // No archive: upstream supplied every bar, so upstream is named — the same string the configured
  // loader name would have given, but now because it is true.
  const upstreamOnly = await postWithLoader(["read"], body, commandsWith(trade()),
    createCandleLoader({ provider: provider(), now: () => NOW }));
  assert.equal(upstreamOnly.response.status, 200, upstreamOnly.json.error?.message ?? "");
  assert.equal(upstreamOnly.json.data?.provenance?.provider, "yahoo_finance");

  // Archive covers every session: the archive is named even though the loader's configured
  // provider is yahoo_finance (before W19 this response claimed yahoo_finance regardless).
  const archiveOnly = await postWithLoader(["read"], body, commandsWith(trade()),
    createCandleLoader({ provider: provider(), archive: archiveReader("all"), now: () => NOW }));
  assert.equal(archiveOnly.response.status, 200, archiveOnly.json.error?.message ?? "");
  assert.equal(archiveOnly.json.data?.provenance?.provider, "databento_archive");

  // Mixed window: the trade session's tail comes from upstream, so both are named.
  const mixed = await postWithLoader(["read"], body, commandsWith(trade()),
    createCandleLoader({ provider: provider(), archive: archiveReader("partial-last-session"), now: () => NOW }));
  assert.equal(mixed.response.status, 200, mixed.json.error?.message ?? "");
  assert.equal(mixed.json.data?.provenance?.provider, "databento_archive+yahoo_finance");
});
