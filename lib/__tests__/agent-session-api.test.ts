// RM-C4: canonical session read model (`buildAgentSessionModel`) and `GET /api/v1/session` pipeline tests.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeAccount } from "../accounts.ts";
import { createRateLimiter } from "../agent/http.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { buildAgentSessionModel, handleAgentSessionRoute } from "../agent/session.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { reasonChipsFor } from "../calls.ts";
import { sanitizeCall } from "../calls-sanitize.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import type { AgentListFilters, JournalCommands } from "../commands/journal-commands.ts";
import { makeDailyReview } from "../daily-review.ts";
import { DEFAULT_MOOD_REGISTRY, userMoodRecord } from "../mood.ts";
import type { CollectionKey, ListQuery } from "../persistence/contract.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { newPlanningSession } from "../plans.ts";
import { PLAYBOOK_SEEDS } from "../playbooks.ts";
import { sessionDate } from "../session.ts";
import { buildSessionSummary } from "../session-summary.ts";
import { DEFAULT_OWNER_USER_ID, normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";
import type { FakeSupabase } from "./fake-supabase.ts";

const TUESDAY = "2026-11-24";
const WEDNESDAY = "2026-11-25";
const OWNER = "00000000-0000-4000-8000-00000000000a";
const NOW_MS = Date.parse("2026-11-24T20:00:00.000Z");
const GOOD_ENV: AgentEnv = { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" };

function trade(id: string, over: Partial<TradeRecord> = {}): TradeRecord {
  return normalizeTrade({
    id,
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    status: "closed",
    entry_time: "2026-11-24T14:30:00.000Z",
    exit_time: "2026-11-24T14:45:00.000Z",
    entry_price: 6000,
    exit_price: 6004,
    initial_stop_price: 5996,
    stop_loss_price: 5996,
    playbook_id: "orb-reclaim",
    checklist_state: [{ id: "htf-bias", label: "HTF bias", checked: true }],
    quick_tags: ["A+ Patience"],
    note: "Clean reclaim",
    is_sample: false,
    ...over,
  });
}

function makeCall(id: string, over: Record<string, unknown> = {}) {
  const cutReason = reasonChipsFor("cut")[0];
  const skipReason = reasonChipsFor("skip")[0];
  const isSkip = over.kind === "skip";
  const reason = isSkip ? skipReason : cutReason;
  const parsed = sanitizeCall({
    id,
    user_id: DEFAULT_OWNER_USER_ID,
    kind: isSkip ? "skip" : "cut",
    made_at: "2026-11-24T14:40:00.000Z",
    recorded_at: "2026-11-24T14:41:00.000Z",
    trade_id: isSkip ? null : "t-real-1",
    plan_session_id: null,
    playbook_id: "orb-reclaim",
    price: 6002,
    price_ticks: 24008,
    signal_direction: null,
    reasons: [{ id: reason.id, label: reason.label, family: reason.family }],
    note: "Momentum stalled",
    conviction: 2,
    prompt_id: null,
    prompt_question: "Why?",
    origin: "manual",
    trigger: null,
    rule: null,
    made_at_basis: "exact",
    ...over,
  });
  assert.ok(parsed, `invalid call fixture ${id}`);
  return parsed;
}

function fixtureWorld() {
  const evalAcct = makeAccount({
    id: "acct-eval",
    name: "Eval 50k",
    starting_balance_cents: 5_000_000,
    now: "2026-11-01T00:00:00.000Z",
    r_size_cents: 25_000,
    mode: "eval",
  });
  const liveAcct = makeAccount({
    id: "acct-live",
    name: "Live Main",
    starting_balance_cents: 5_000_000,
    now: "2026-11-01T00:00:00.000Z",
    r_size_cents: 50_000,
    mode: "live",
  });
  const replayAcct = makeAccount({
    id: "acct-replay",
    name: "Bar Replay",
    starting_balance_cents: 5_000_000,
    now: "2026-11-01T00:00:00.000Z",
    r_size_cents: 30_000,
    mode: "replay",
  });

  const real1 = trade("t-real-1", { account_id: evalAcct.id, entry_price: 6000, exit_price: 6010, initial_stop_price: 5995, stop_loss_price: 5995 });
  const real2 = trade("t-real-2", {
    account_id: liveAcct.id,
    entry_time: "2026-11-24T15:00:00.000Z",
    exit_time: "2026-11-24T15:10:00.000Z",
    entry_price: 6010,
    exit_price: 6006,
    initial_stop_price: 6005,
    stop_loss_price: 6005,
    quick_tags: ["Chased Entry"],
  });
  const replayTrade = trade("t-replay-1", { account_id: replayAcct.id, entry_time: "2026-11-24T16:00:00.000Z", exit_time: "2026-11-24T16:10:00.000Z" });
  const sample = trade("t-sample-1", { account_id: evalAcct.id, is_sample: true });
  const otherDay = trade("t-wed-1", { account_id: evalAcct.id, entry_time: "2026-11-25T14:30:00.000Z", exit_time: "2026-11-25T14:45:00.000Z" });

  const planTue = newPlanningSession({
    id: "plan-tue",
    session_date: TUESDAY,
    name: "Tuesday Pre-Market",
    preset: "pre_market",
    anchor_time_utc: "2026-11-24T14:30:00.000Z",
    observations: "Watch ONH sweep",
    bias: "bullish",
    watch_playbook_ids: ["orb-reclaim"],
    levels: [],
    symbol: "MES",
    now: "2026-11-24T13:30:00.000Z",
  });
  const planArchived = {
    ...newPlanningSession({
      id: "plan-tue-arch",
      session_date: TUESDAY,
      name: "Archived Plan",
      preset: null,
      anchor_time_utc: null,
      observations: "Old",
      bias: null,
      watch_playbook_ids: [],
      levels: [],
      symbol: "MES",
      now: "2026-11-24T13:00:00.000Z",
    }),
    archived: true,
  };
  const planWed = newPlanningSession({
    id: "plan-wed",
    session_date: WEDNESDAY,
    name: "Wednesday Plan",
    preset: null,
    anchor_time_utc: null,
    observations: "Next day",
    bias: null,
    watch_playbook_ids: [],
    levels: [],
    symbol: "MES",
    now: "2026-11-25T13:00:00.000Z",
  });

  const moodReal = userMoodRecord({ id: "m-real", trade_id: real1.id, now: "2026-11-24T14:31:00.000Z" }, DEFAULT_MOOD_REGISTRY, { calm: 0.8 });
  const moodReplay = userMoodRecord({ id: "m-replay", trade_id: replayTrade.id, now: "2026-11-24T16:01:00.000Z" }, DEFAULT_MOOD_REGISTRY, { fomo: 0.7 });
  const moodSample = userMoodRecord({ id: "m-sample", trade_id: sample.id, now: "2026-11-24T14:31:00.000Z" }, DEFAULT_MOOD_REGISTRY, { fear: 0.5 });

  const callReal = makeCall("c-real", { trade_id: real1.id });
  const callSkipTue = makeCall("c-skip", { kind: "skip", trade_id: null, plan_session_id: planTue.id });
  const callReplay = makeCall("c-replay", { trade_id: replayTrade.id });
  const callSample = makeCall("c-sample", { trade_id: sample.id });
  const callWed = makeCall("c-wed", { kind: "skip", trade_id: null, plan_session_id: planWed.id, made_at: "2026-11-25T14:40:00.000Z" });

  const reviewWhole = makeDailyReview({
    id: "review-2026-11-24",
    session_date: TUESDAY,
    account_id: null,
    trade_ids: [real1.id, real2.id],
    plan_ids: [planTue.id],
    lesson: "Respect the reclaim",
    status: "done",
    recorded_at: "2026-11-24T21:30:00.000Z",
  });
  const reviewEval = makeDailyReview({
    id: "review-2026-11-24-acct-eval",
    session_date: TUESDAY,
    account_id: evalAcct.id,
    trade_ids: [real1.id],
    plan_ids: [planTue.id],
    lesson: "Eval stayed disciplined",
    status: "draft",
    recorded_at: "2026-11-24T21:35:00.000Z",
  });

  return {
    accounts: [evalAcct, liveAcct, replayAcct],
    trades: [real1, real2, replayTrade, sample, otherDay],
    plans: [planTue, planArchived, planWed],
    dailyReviews: [reviewWhole, reviewEval],
    moods: [moodReal, moodReplay, moodSample],
    calls: [callReal, callSkipTue, callReplay, callSample, callWed],
    playbooks: [...PLAYBOOK_SEEDS],
    archiveStatus: {
      state: "healthy" as const,
      available: true,
      symbol: "MES=F",
      newestBarIso: "2026-11-24T19:59:00.000Z",
      coveredSessions: 10,
      missingRecentSessions: 0,
      missingRecentSessionDetails: [],
      missingRecentSessionsProvisional: false,
      lastJob: null,
      warning: null,
    },
  };
}

test("buildAgentSessionModel returns Tuesday session records, derived R, isolated replay count, and byte-for-byte RM-C2 summary", () => {
  const fx = fixtureWorld();
  const result = buildAgentSessionModel({ ...fx, date: TUESDAY, nowMs: NOW_MS });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const data = result.value;

  assert.equal(data.session_date, TUESDAY);
  assert.equal(data.account_id, null);
  assert.equal(data.account, null);
  assert.deepEqual(data.plans.map((p) => p.id), ["plan-tue"]);
  assert.deepEqual(data.trades.map((t) => t.id), ["t-real-1", "t-real-2"]);
  assert.equal(data.replay_count, 1);

  // Derived fields from deriveTrade + account R (Eval 1R = $250, Live 1R = $500).
  const [t1, t2] = data.trades;
  assert.equal(t1.derived.pnl_cents, 5000); // +10 pts MES = $50
  assert.equal(t1.derived.r_size_cents, 25000);
  assert.equal(t1.derived.r_size_source, "account");
  assert.equal(t1.derived.result_r, 0.2); // $50 / $250
  assert.equal(t1.derived.risk_cents, 2500); // 5 pts MES = $25
  assert.equal(t1.derived.risk_r, 0.1);
  assert.equal(t1.derived.playbook_name, "ORB Reclaim");

  assert.equal(t2.derived.pnl_cents, -2000); // -4 pts MES = -$20
  assert.equal(t2.derived.r_size_cents, 50000);
  assert.equal(t2.derived.result_r, -0.04); // -$20 / $500

  // Sample and replay moods/calls never leak into the default live view.
  assert.deepEqual(data.moods.map((m) => m.id), ["m-real"]);
  assert.deepEqual(data.calls.map((c) => c.id), ["c-real", "c-skip"]);
  assert.equal(data.daily_review?.id, "review-2026-11-24");

  assert.equal(data.data_quality.excluded_sample_count, 1);
  assert.equal(data.data_quality.excluded_replay_count, 1);
  assert.equal(data.data_quality.missing_archive_sessions, 0);
  assert.ok(data._untrusted_user_text_fields.includes("trades[].note"));
  assert.ok(data._untrusted_user_text_fields.includes("daily_review.lesson"));

  // Summary matches RM-C2 buildSessionSummary byte-for-byte.
  const expectedSummary = buildSessionSummary({
    sessionDate: TUESDAY,
    plans: fx.plans.filter((p) => p.session_date === TUESDAY && !p.archived),
    trades: fx.trades.filter((t) => !t.is_sample && sessionDate(t.entry_time) === TUESDAY),
    accounts: fx.accounts,
    review: fx.dailyReviews[0],
    process: { followed: 1, total: 2 },
    dataConfidence: { unresolvedFillTimes: 0, missingArchiveSessions: 0, unverifiedFillTimes: null },
  });
  assert.equal(JSON.stringify(data.summary), JSON.stringify(expectedSummary));
});

test("buildAgentSessionModel validates date (400 on invalid, defaults to current session date when omitted)", () => {
  const fx = fixtureWorld();
  for (const bad of ["not-a-date", "2026-02-30", "2026/11/24", ""]) {
    const res = buildAgentSessionModel({ ...fx, date: bad, nowMs: NOW_MS });
    assert.equal(res.ok, false, bad);
    if (!res.ok) {
      assert.equal(res.status, 400);
      assert.equal(res.error.code, "invalid");
    }
  }
  const omitted = buildAgentSessionModel({ ...fx, date: undefined, nowMs: NOW_MS });
  assert.equal(omitted.ok, true);
  if (omitted.ok) assert.equal(omitted.value.session_date, sessionDate(NOW_MS));
});

test("buildAgentSessionModel isolates replay trades unless account_id explicitly selects a replay account", () => {
  const fx = fixtureWorld();

  const evalScoped = buildAgentSessionModel({ ...fx, date: TUESDAY, accountId: "acct-eval", nowMs: NOW_MS });
  assert.equal(evalScoped.ok, true);
  if (evalScoped.ok) {
    assert.equal(evalScoped.value.account?.id, "acct-eval");
    assert.deepEqual(evalScoped.value.trades.map((t) => t.id), ["t-real-1"]);
    assert.equal(evalScoped.value.replay_count, 0);
    assert.equal(evalScoped.value.daily_review?.id, "review-2026-11-24-acct-eval");
    assert.equal(evalScoped.value.summary.counts.real, 1);
    assert.equal(evalScoped.value.summary.counts.replay, 0);
    assert.equal(evalScoped.value.summary.review.state, "draft");
  }

  const replayScoped = buildAgentSessionModel({ ...fx, date: TUESDAY, accountId: "acct-replay", nowMs: NOW_MS });
  assert.equal(replayScoped.ok, true);
  if (replayScoped.ok) {
    assert.equal(replayScoped.value.account?.mode, "replay");
    assert.deepEqual(replayScoped.value.trades.map((t) => t.id), ["t-replay-1"]);
    assert.equal(replayScoped.value.replay_count, 1);
    assert.equal(replayScoped.value.data_quality.excluded_replay_count, 0);
    assert.deepEqual(replayScoped.value.moods.map((m) => m.id), ["m-replay"]);
    // W10-B9: the Skip hangs off an unscoped (legacy Trading) plan, so a Practice account read leaves it out.
    assert.deepEqual(replayScoped.value.calls.map((c) => c.id), ["c-replay"]);
    assert.equal(replayScoped.value.summary.counts.real, 0);
    assert.equal(replayScoped.value.summary.counts.replay, 1);
  }
});

// ---- HTTP pipeline tests (`handleAgentSessionRoute`) ----------------------------------------------------------------

function chain(run: (filters: Record<string, string>) => unknown): AgentQuery {
  const filters: Record<string, string> = {};
  const query = {
    eq(col: string, val: string) { filters[col] = val; return query; },
    maybeSingle() { return Promise.resolve(run(filters)); },
    then(onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) { return Promise.resolve(run(filters)).then(onOk, onErr); },
  };
  return query as unknown as AgentQuery;
}

function makeDeps(fakeDb: FakeSupabase) {
  const tokens = new Map<string, { id: string; user_id: string; scopes: string[]; revoked_at: string | null }>();
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_tokens") {
        return {
          select: () => chain((f) => ({ data: tokens.get(f.token_hash) ?? null, error: null })),
          update: () => chain(() => ({ data: null, error: null })),
          insert: () => Promise.resolve({ error: null }),
        };
      }
      return {
        select: () => { throw new Error(`must not read ${table}`); },
        update: () => { throw new Error(`must not update ${table}`); },
        insert: () => Promise.resolve({ error: null }),
      };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { email: `${id}@owner.test` } }, error: null }),
        generateLink: async ({ email }: { email: string }) => ({ data: { properties: { hashed_token: `h:${email}` } }, error: null }),
      },
    },
  } as unknown as AdminLike;

  const anon = {
    auth: {
      verifyOtp: async () => ({
        data: { session: { access_token: "acc-1", refresh_token: "ref-1", expires_at: Math.floor((NOW_MS + 3_600_000) / 1000) } },
        error: null,
      }),
      refreshSession: async () => ({ data: { session: null }, error: { message: "unused" } }),
    },
  } as unknown as AnonAuthLike;

  const deps: AgentServerDeps = {
    env: GOOD_ENV,
    admin,
    anon,
    userClient: () => ({ from: (t) => fakeDb.from(t), rpc: (fn, args) => fakeDb.rpc(fn, args) }),
    now: () => NOW_MS,
  };
  return { deps, tokens, limiter: createRateLimiter({ limit: 120, windowMs: 60_000, now: () => NOW_MS }) };
}

beforeEach(() => {
  __resetAgentSessionCache();
});

test("handleAgentSessionRoute enforces read scope, returns 200 session payload, and returns 400 on invalid date", async () => {
  const fakeDb = createFakeSupabase(OWNER);
  const fx = fixtureWorld();
  const repo = createSupabaseAdapter({ client: fakeDb, candles: createMemoryCandleStore() }).repositories;
  for (const a of fx.accounts) await repo.accounts.put(OWNER, a);
  for (const t of fx.trades) await repo.trades.put(OWNER, t);
  for (const p of fx.plans) await repo.plans.put(OWNER, p);
  for (const r of fx.dailyReviews) await repo.daily_reviews.put(OWNER, r);
  for (const m of fx.moods) await repo.mood_records.put(OWNER, m);
  for (const c of fx.calls) await repo.calls.put(OWNER, c);

  const { deps, tokens, limiter } = makeDeps(fakeDb);
  const readTok = generateAgentToken().token;
  tokens.set(await hashAgentToken(readTok), { id: "tok-read", user_id: OWNER, scopes: ["read"], revoked_at: null });
  const writeTok = generateAgentToken().token;
  tokens.set(await hashAgentToken(writeTok), { id: "tok-write", user_id: OWNER, scopes: ["write"], revoked_at: null });

  const forbidden = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}`, { headers: { authorization: `Bearer ${writeTok}` } }),
    { deps, limiter, archiveStatus: fx.archiveStatus },
  );
  assert.equal(forbidden.status, 403);

  const badDate = await handleAgentSessionRoute(
    new Request("https://mogmine.test/api/v1/session?date=2026-02-30", { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, archiveStatus: fx.archiveStatus },
  );
  assert.equal(badDate.status, 400);
  const badJson = (await badDate.json()) as { ok: boolean; error: { code: string } };
  assert.equal(badJson.ok, false);
  assert.equal(badJson.error.code, "invalid");

  const okRes = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}`, { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, archiveStatus: fx.archiveStatus },
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("Cache-Control"), "no-store");
  const okJson = (await okRes.json()) as { ok: boolean; data: { session_date: string; trades: Array<{ id: string }>; replay_count: number; daily_review: { id: string } } };
  assert.equal(okJson.ok, true);
  assert.equal(okJson.data.session_date, TUESDAY);
  assert.deepEqual(okJson.data.trades.map((t) => t.id), ["t-real-1", "t-real-2"]);
  assert.equal(okJson.data.replay_count, 1);
  assert.equal(okJson.data.daily_review.id, "review-2026-11-24");

  const replayRes = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}&account_id=acct-replay`, { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, archiveStatus: fx.archiveStatus },
  );
  assert.equal(replayRes.status, 200);
  const replayJson = (await replayRes.json()) as { ok: boolean; data: { trades: Array<{ id: string }>; replay_count: number } };
  assert.deepEqual(replayJson.data.trades.map((t) => t.id), ["t-replay-1"]);
  assert.equal(replayJson.data.replay_count, 1);
});

test("handleAgentSessionRoute scopes repository/command queries and safely post-filters when an adapter ignores filters", async () => {
  const fakeDb = createFakeSupabase(OWNER);
  const fx = fixtureWorld();
  const repos = createSupabaseAdapter({ client: fakeDb, candles: createMemoryCandleStore() }).repositories;
  for (const a of fx.accounts) await repos.accounts.put(OWNER, a);
  for (const t of fx.trades) await repos.trades.put(OWNER, t);
  for (const p of fx.plans) await repos.plans.put(OWNER, p);
  for (const r of fx.dailyReviews) await repos.daily_reviews.put(OWNER, r);
  for (const m of fx.moods) await repos.mood_records.put(OWNER, m);
  for (const c of fx.calls) await repos.calls.put(OWNER, c);

  const repoListCalls: Array<{ key: CollectionKey; query: ListQuery | undefined }> = [];
  const wrappedRepos = {
    ...repos,
    mood_records: {
      ...repos.mood_records,
      list: (who: string, query?: ListQuery) => {
        repoListCalls.push({ key: "mood_records", query });
        return repos.mood_records.list(who, query);
      },
    },
  };
  const baseCommands = createJournalCommands(wrappedRepos, OWNER);
  const listCalls: Array<{ key: CollectionKey; query: ListQuery | undefined }> = [];
  const filteredCalls: Array<{ key: CollectionKey; query: ListQuery | undefined; filters: AgentListFilters | undefined }> = [];
  const spyCommands: JournalCommands = {
    ...baseCommands,
    list(key, query) {
      listCalls.push({ key, query });
      return baseCommands.list(key, query);
    },
    listFiltered(key, query, filters) {
      filteredCalls.push({ key, query, filters });
      return baseCommands.listFiltered(key, query, filters);
    },
  };

  const { deps, tokens, limiter } = makeDeps(fakeDb);
  const readTok = generateAgentToken().token;
  tokens.set(await hashAgentToken(readTok), { id: "tok-spy", user_id: OWNER, scopes: ["read"], revoked_at: null });

  const res = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}&account_id=acct-eval`, { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, commands: spyCommands, archiveStatus: fx.archiveStatus },
  );
  assert.equal(res.status, 200);

  assert.deepEqual(filteredCalls, [
    { key: "trades", query: { includeArchived: false, includeSamples: true }, filters: { session_date: TUESDAY, account_id: "acct-eval" } },
    { key: "plans", query: { includeArchived: true, includeSamples: false }, filters: { session_date: TUESDAY } },
    { key: "daily_reviews", query: { includeArchived: false, includeSamples: false }, filters: { session_date: TUESDAY } },
  ]);
  assert.deepEqual(
    listCalls.filter((c) => c.key === "mood_records"),
    [{ key: "mood_records", query: { includeArchived: false, includeSamples: false, parentId: "t-real-1" } }],
  );
  assert.deepEqual(repoListCalls, [
    { key: "mood_records", query: { includeArchived: false, includeSamples: false, parentId: "t-real-1" } },
  ]);

  // Empty session date must not issue any mood_records queries.
  listCalls.length = 0;
  filteredCalls.length = 0;
  const emptyRes = await handleAgentSessionRoute(
    new Request("https://mogmine.test/api/v1/session?date=2026-11-10", { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, commands: spyCommands, archiveStatus: fx.archiveStatus },
  );
  assert.equal(emptyRes.status, 200);
  assert.equal(listCalls.filter((c) => c.key === "mood_records").length, 0);

  // Invalid date fails fast before touching repository queries.
  listCalls.length = 0;
  filteredCalls.length = 0;
  const badRes = await handleAgentSessionRoute(
    new Request("https://mogmine.test/api/v1/session?date=2026-02-30", { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, commands: spyCommands, archiveStatus: fx.archiveStatus },
  );
  assert.equal(badRes.status, 400);
  assert.equal(listCalls.length, 0);
  assert.equal(filteredCalls.length, 0);

  // An adapter/command double that ignores filters and returns all records is safely post-filtered without duplicating moods.
  const unfilteredCommands: JournalCommands = {
    ...baseCommands,
    list: (key) => baseCommands.list(key),
    listFiltered: (key) => baseCommands.list(key),
  };
  const fallbackRes = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}&account_id=acct-eval`, { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, commands: unfilteredCommands, archiveStatus: fx.archiveStatus },
  );
  assert.equal(fallbackRes.status, 200);
  const fallbackJson = (await fallbackRes.json()) as {
    data: { trades: Array<{ id: string }>; plans: Array<{ id: string }>; moods: Array<{ id: string }>; daily_review: { id: string } };
  };
  assert.deepEqual(fallbackJson.data.trades.map((t) => t.id), ["t-real-1"]);
  assert.deepEqual(fallbackJson.data.plans.map((p) => p.id), ["plan-tue"]);
  assert.deepEqual(fallbackJson.data.moods.map((m) => m.id), ["m-real"]);
  assert.equal(fallbackJson.data.daily_review.id, "review-2026-11-24-acct-eval");
});

test("CME Globex 18:00 ET evening rollover assigns prior-UTC-day evening trades to the next session_date", async () => {
  const fakeDb = createFakeSupabase(OWNER);
  const fx = fixtureWorld();
  // Monday 2026-11-23 18:30 EST = 2026-11-23T23:30:00Z -> belongs to Tuesday 2026-11-24 session.
  const monEveGlobex = trade("t-globex-mon-eve", {
    account_id: "acct-eval",
    entry_time: "2026-11-23T23:30:00.000Z",
    exit_time: "2026-11-23T23:45:00.000Z",
  });
  // Sunday 2026-11-22 18:30 EST = 2026-11-22T23:30:00Z -> belongs to Monday 2026-11-23 session (must not appear on Tuesday).
  const sunEveGlobex = trade("t-globex-sun-eve", {
    account_id: "acct-eval",
    entry_time: "2026-11-22T23:30:00.000Z",
    exit_time: "2026-11-22T23:45:00.000Z",
  });
  // Tuesday 2026-11-24 18:30 EST = 2026-11-24T23:30:00Z -> belongs to Wednesday 2026-11-25 session (must not appear on Tuesday).
  const tueEveGlobex = trade("t-globex-tue-eve", {
    account_id: "acct-eval",
    entry_time: "2026-11-24T23:30:00.000Z",
    exit_time: "2026-11-24T23:45:00.000Z",
  });

  const repo = createSupabaseAdapter({ client: fakeDb, candles: createMemoryCandleStore() }).repositories;
  for (const a of fx.accounts) await repo.accounts.put(OWNER, a);
  for (const t of [monEveGlobex, sunEveGlobex, tueEveGlobex]) await repo.trades.put(OWNER, t);

  const { deps, tokens, limiter } = makeDeps(fakeDb);
  const readTok = generateAgentToken().token;
  tokens.set(await hashAgentToken(readTok), { id: "tok-globex", user_id: OWNER, scopes: ["read"], revoked_at: null });

  const tueRes = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${TUESDAY}&account_id=acct-eval`, { headers: { authorization: `Bearer ${readTok}` } }),
    { deps, limiter, archiveStatus: fx.archiveStatus },
  );
  assert.equal(tueRes.status, 200);
  const tueJson = (await tueRes.json()) as { data: { trades: Array<{ id: string; derived: { session_date: string } }> } };
  assert.deepEqual(tueJson.data.trades.map((t) => t.id), ["t-globex-mon-eve"]);
  assert.equal(tueJson.data.trades[0].derived.session_date, TUESDAY);
});

test("historical session data_quality isolates past session coverage, explicit account_id scope, and whole-day daily_review fallback", () => {
  const fx = fixtureWorld();
  const LAST_TUESDAY = "2026-11-17";
  const TWO_WEEKS_AGO = "2026-11-10";

  const histEvalTrade = trade("t-hist-eval", {
    account_id: "acct-eval",
    entry_time: "2026-11-10T14:30:00.000Z",
    exit_time: "2026-11-10T14:40:00.000Z",
    initial_stop_price: null,
    stop_loss_price: null,
    review_status: "new",
  });
  const histEvalSample = trade("t-hist-sample", {
    account_id: "acct-eval",
    entry_time: "2026-11-10T15:00:00.000Z",
    exit_time: "2026-11-10T15:10:00.000Z",
    is_sample: true,
  });
  const histLiveTrade = trade("t-hist-live", {
    account_id: "acct-live",
    entry_time: "2026-11-10T16:00:00.000Z",
    exit_time: "2026-11-10T16:15:00.000Z",
    initial_stop_price: 5995,
    stop_loss_price: 5995,
    review_status: "reviewed",
  });
  const histWholeReview = makeDailyReview({
    id: "review-2026-11-10",
    session_date: TWO_WEEKS_AGO,
    account_id: null,
    trade_ids: [histEvalTrade.id, histLiveTrade.id],
    lesson: "Patience",
    status: "done",
    recorded_at: "2026-11-10T21:30:00.000Z",
  });

  // Today has 2 missing recent sessions: must NOT pollute an older historical date.
  const degradedTodayArchive = { ...fx.archiveStatus, state: "attention" as const, missingRecentSessions: 2 };
  const histLiveRes = buildAgentSessionModel({
    ...fx,
    trades: [...fx.trades, histEvalTrade, histEvalSample, histLiveTrade],
    dailyReviews: [...fx.dailyReviews, histWholeReview],
    date: TWO_WEEKS_AGO,
    accountId: "acct-live",
    archiveStatus: degradedTodayArchive,
    nowMs: NOW_MS,
  });
  assert.equal(histLiveRes.ok, true);
  if (histLiveRes.ok) {
    assert.equal(histLiveRes.value.daily_review?.id, "review-2026-11-10");
    assert.equal(histLiveRes.value.summary.review.state, "done");
    assert.equal(histLiveRes.value.data_quality.missing_archive_sessions, null);
    assert.equal(histLiveRes.value.data_quality.needs_attention, false);
    assert.equal(histLiveRes.value.data_quality.unverified, true);
    assert.equal(histLiveRes.value.data_quality.excluded_sample_count, 0);
    assert.equal(histLiveRes.value.data_quality.trades_missing_initial_stop, 0);
    assert.equal(histLiveRes.value.data_quality.unreviewed_trades, 0);
  }

  // Explicit per-session coverage makes historical data_quality exact (complete vs missing).
  const completeCovered = buildAgentSessionModel({
    ...fx,
    trades: [],
    dailyReviews: [histWholeReview],
    date: TWO_WEEKS_AGO,
    accountId: "acct-live",
    archiveStatus: degradedTodayArchive,
    sessionCoverage: { session_date: TWO_WEEKS_AGO, status: "complete" },
    nowMs: NOW_MS,
  });
  assert.equal(completeCovered.ok, true);
  if (completeCovered.ok) {
    assert.equal(completeCovered.value.data_quality.missing_archive_sessions, 0);
    assert.equal(completeCovered.value.data_quality.unverified_fill_times, 0);
    assert.equal(completeCovered.value.data_quality.unverified, false);
    assert.equal(completeCovered.value.data_quality.needs_attention, false);
  }

  const partialCovered = buildAgentSessionModel({
    ...fx,
    trades: [histLiveTrade],
    dailyReviews: [histWholeReview],
    date: TWO_WEEKS_AGO,
    archiveStatus: fx.archiveStatus,
    sessionCoverage: { session_date: TWO_WEEKS_AGO, status: "partial" },
    nowMs: NOW_MS,
  });
  assert.equal(partialCovered.ok, true);
  if (partialCovered.ok) {
    assert.equal(partialCovered.value.data_quality.missing_archive_sessions, 1);
    assert.equal(partialCovered.value.data_quality.needs_attention, true);
  }

  // Recent 5-session window (last Tuesday) with 0 missing recent sessions stays verified 0.
  const recentTue = buildAgentSessionModel({
    ...fx,
    trades: [],
    date: LAST_TUESDAY,
    archiveStatus: fx.archiveStatus,
    nowMs: NOW_MS,
  });
  assert.equal(recentTue.ok, true);
  if (recentTue.ok) {
    assert.equal(recentTue.value.data_quality.missing_archive_sessions, 0);
    assert.equal(recentTue.value.data_quality.unverified, false);
  }
});
