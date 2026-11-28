// RM-D1: end-to-end daily review persistence round-trip:
// Device 1 create -> repository/sync persistence -> /api/v1/records/daily_reviews read & update ->
// Device 2 pull via repository/sync, plus (session_date, account_id) uniqueness and zero data loss.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeDailyReview } from "../daily-review.ts";
import type { DailyReview } from "../daily-review.ts";
import {
  configureDailyReviewsSyncForTests,
  getDailyReviews,
  hydrateDailyReviews,
  resetDailyReviewsForTests,
  upsertDailyReview,
} from "../daily-review-store.ts";
import { handleAgentRequest } from "../agent/handle.ts";
import type { AgentRoute } from "../agent/dispatch.ts";
import { decodeRouteParam, isCollectionKey, parseIncludeDerived, parseListQuery } from "../agent/http.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentEnv, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { resetSyncRegistryForTests } from "../persistence/store-sync.ts";
import { createFakeSupabase } from "./fake-supabase.ts";
import type { FakeSupabase } from "./fake-supabase.ts";
import { UID, adapterFor, installDevice, removeDevice, settle, storeSyncOptions } from "./store-sync-harness.ts";

const TABLE = "mogmine_daily_reviews";
const NOW_MS = Date.parse("2026-11-24T22:00:00.000Z");
const GOOD_ENV: AgentEnv = { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" };

function buildRecordsRoute(url: URL, method: string, body: unknown): AgentRoute | null {
  const [head, first, second] = url.pathname.split("/").slice(3);
  if (head !== "records" || !first || !isCollectionKey(first)) return null;
  if (second === undefined) {
    if (method === "GET") return { kind: "list", type: first, query: parseListQuery(url.searchParams) };
    if (method === "POST") return { kind: "create", type: first, body };
    return null;
  }
  const id = decodeRouteParam(second);
  if (id === null) return null;
  if (method === "GET") return { kind: "read", type: first, id, includeDerived: parseIncludeDerived(url.searchParams) };
  if (method === "PATCH") return { kind: "update", type: first, id, body };
  if (method === "DELETE") return { kind: "remove", type: first, id };
  return null;
}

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
        data: { session: { access_token: "acc-uid", refresh_token: "ref-uid", expires_at: Math.floor((NOW_MS + 3_600_000) / 1000) } },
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
  return { deps, tokens };
}

async function apiCall(
  deps: AgentServerDeps,
  token: string,
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(options.headers ?? {}) };
  const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  if (payload !== undefined) headers["content-type"] = "application/json";
  const req = new Request(`https://mogmine.test${path}`, { method, headers, body: payload });
  const res = await handleAgentRequest(req, (url, body) => buildRecordsRoute(url, method, body), { deps });
  const json = (await res.json()) as { ok: boolean; data?: unknown; error?: { code: string; message: string } };
  return { status: res.status, json };
}

beforeEach(() => {
  __resetAgentSessionCache();
});

afterEach(() => {
  resetDailyReviewsForTests();
  resetSyncRegistryForTests();
  removeDevice();
});

test("RM-D1: create -> repository persistence -> /api/v1/records/daily_reviews read & update -> second-device pull with zero data loss", async () => {
  const fake = createFakeSupabase(UID);
  const { deps, tokens } = makeDeps(fake);
  const token = generateAgentToken().token;
  tokens.set(await hashAgentToken(token), { id: "tok-rw", user_id: UID, scopes: ["read", "write"], revoked_at: null });

  // 1. Device 1 creates and persists a daily review with points, trade/plan links, and lesson.
  installDevice();
  const device1Sync = storeSyncOptions(fake);
  const sync1 = configureDailyReviewsSyncForTests(device1Sync.options);
  hydrateDailyReviews();
  await sync1.pull();

  const initial: DailyReview = makeDailyReview({
    id: "review-2026-11-24",
    user_id: UID,
    session_date: "2026-11-24",
    account_id: null,
    trade_ids: ["t-1", "t-2"],
    plan_ids: ["plan-tue"],
    points: [
      { id: "pt-1", kind: "went_well", text: "Waited for 9:35 reclaim", trade_id: "t-1" },
      { id: "pt-2", kind: "mistake", text: "Chased afternoon chop", trade_id: "t-2" },
    ],
    lesson: "Stop trading after first target hit",
    status: "draft",
    recorded_at: "2026-11-24T21:15:00.000Z",
  });

  const saved1 = upsertDailyReview(initial);
  assert.ok(saved1);
  device1Sync.timers.fire();
  await settle();
  assert.equal(sync1.getState().status, "synced");

  const storedRepo = await adapterFor(fake).repositories.daily_reviews.get(UID, initial.id);
  assert.equal(storedRepo.ok, true);
  if (!storedRepo.ok) return;
  assert.equal(storedRepo.value.record.lesson, "Stop trading after first target hit");

  // 2. /api/v1/records/daily_reviews list, read, optimistic-concurrency check, and PATCH update.
  const listed = await apiCall(deps, token, "GET", "/api/v1/records/daily_reviews?session_date=2026-11-24");
  assert.equal(listed.status, 200);
  const rows = listed.json.data as Array<{ id: string; _untrusted_user_text_fields?: string[] }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, initial.id);
  assert.deepEqual(rows[0]._untrusted_user_text_fields, ["lesson", "points"]);

  const read = await apiCall(deps, token, "GET", `/api/v1/records/daily_reviews/${initial.id}`);
  assert.equal(read.status, 200);
  const readPayload = read.json.data as { record: DailyReview; meta: { updated_at: string } };
  assert.equal(readPayload.record.points.length, 2);

  const stalePatch = await apiCall(deps, token, "PATCH", `/api/v1/records/daily_reviews/${initial.id}`, {
    headers: { "if-match": "1999-01-01T00:00:00.000Z" },
    body: { status: "done" },
  });
  assert.equal(stalePatch.status, 409);

  const updatedPoints = [
    ...initial.points,
    { id: "pt-3", kind: "next_time" as const, text: "Walk away at +2R", trade_id: null },
  ];
  const patched = await apiCall(deps, token, "PATCH", `/api/v1/records/daily_reviews/${initial.id}`, {
    headers: { "if-match": readPayload.meta.updated_at },
    body: {
      points: updatedPoints,
      lesson: "One A+ setup and done",
      status: "done",
    },
  });
  assert.equal(patched.status, 200);

  // 3. Second device (fresh localStorage) pulls from Supabase via repository/sync with zero data loss.
  resetDailyReviewsForTests();
  resetSyncRegistryForTests();
  removeDevice();

  const device2Memory = installDevice();
  const device2Sync = storeSyncOptions(fake);
  const sync2 = configureDailyReviewsSyncForTests(device2Sync.options);
  hydrateDailyReviews();
  await sync2.pull();

  const pulled = getDailyReviews();
  assert.equal(pulled.length, 1);
  const r2 = pulled[0];
  assert.equal(r2.id, initial.id);
  assert.equal(r2.session_date, "2026-11-24");
  assert.equal(r2.account_id, null);
  assert.deepEqual(r2.trade_ids, ["t-1", "t-2"]);
  assert.deepEqual(r2.plan_ids, ["plan-tue"]);
  assert.deepEqual(r2.points, updatedPoints);
  assert.equal(r2.lesson, "One A+ setup and done");
  assert.equal(r2.status, "done");
  assert.equal(r2.recorded_at, "2026-11-24T21:15:00.000Z");
  assert.match(device2Memory.get("mogmine-daily-reviews-v1") ?? "", /One A\+ setup and done/);
});

test("RM-D1: (session_date, account_id) uniqueness is enforced across API creates, updates, and second-device pulls", async () => {
  const fake = createFakeSupabase(UID);
  const { deps, tokens } = makeDeps(fake);
  const token = generateAgentToken().token;
  tokens.set(await hashAgentToken(token), { id: "tok-rw", user_id: UID, scopes: ["read", "write"], revoked_at: null });

  const wholeDay = makeDailyReview({
    id: "review-2026-11-24",
    user_id: UID,
    session_date: "2026-11-24",
    account_id: null,
    lesson: "Whole day lesson",
    recorded_at: "2026-11-24T21:00:00.000Z",
  });
  const createFirst = await apiCall(deps, token, "POST", "/api/v1/records/daily_reviews", { body: wholeDay });
  assert.equal(createFirst.status, 201);

  // Same (session_date, account_id: null) with a different id -> 409 conflict.
  const duplicateWhole = await apiCall(deps, token, "POST", "/api/v1/records/daily_reviews", {
    body: { ...wholeDay, id: "review-2026-11-24-dup" },
  });
  assert.equal(duplicateWhole.status, 409);
  assert.equal(duplicateWhole.json.error?.code, "conflict");

  // Same session_date with a distinct account_id -> allowed (201).
  const accountScoped = makeDailyReview({
    id: "review-2026-11-24-acct-eval",
    user_id: UID,
    session_date: "2026-11-24",
    account_id: "acct-eval",
    lesson: "Eval account lesson",
    recorded_at: "2026-11-24T21:05:00.000Z",
  });
  const createScoped = await apiCall(deps, token, "POST", "/api/v1/records/daily_reviews", { body: accountScoped });
  assert.equal(createScoped.status, 201);

  // Attempting to move the account-scoped review onto the whole-day scope -> 409 conflict.
  const moveConflict = await apiCall(deps, token, "PATCH", `/api/v1/records/daily_reviews/${accountScoped.id}`, {
    body: { account_id: null },
  });
  assert.equal(moveConflict.status, 409);

  // Second device pulls both distinct scopes cleanly without collision.
  installDevice();
  const device2Sync = storeSyncOptions(fake);
  const sync2 = configureDailyReviewsSyncForTests(device2Sync.options);
  hydrateDailyReviews();
  await sync2.pull();

  const pulled = getDailyReviews();
  assert.equal(pulled.length, 2);
  assert.deepEqual(
    pulled.map((r) => `${r.session_date}:${r.account_id ?? "whole"}:${r.lesson}`).sort(),
    ["2026-11-24:acct-eval:Eval account lesson", "2026-11-24:whole:Whole day lesson"],
  );
  assert.equal((fake.tables.get(TABLE) ?? []).length, 2);
});
