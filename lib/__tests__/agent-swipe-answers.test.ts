// GET /swipe/answers on fakes: the agent key decides the owner, and a deck still being swiped gives a count, never an answer.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CONVERGENCE_OPENAPI_PATHS } from "../agent/openapi-convergence.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AgentServerDeps } from "../agent/server-auth.ts";
import { handleSwipeAnswersRequest } from "../agent/swipe-answers.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";

const OWNER = "00000000-0000-4000-8000-00000000000a", OTHER = "00000000-0000-4000-8000-00000000000b";
const V1 = "a".repeat(64), V2 = "b".repeat(64);
type Row = Record<string, unknown>;

beforeEach(() => __resetAgentSessionCache());

/** A thenable query that filters rows on every `eq`, as the database would. */
function query(rows: Row[], error: { message: string } | null = null) {
  const filters: [string, string][] = [];
  const found = () => rows.filter((row) => filters.every(([k, v]) => String(row[k]) === v));
  const q = {
    eq(k: string, v: string) { filters.push([k, v]); return q; },
    maybeSingle: async () => ({ data: found()[0] ?? null, error }),
    then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve({ data: error ? null : found(), error }).then(ok, no),
  };
  return q;
}

async function setup(answered: string[], options: { versions?: string[]; count?: number; scopes?: string[]; broken?: string } = {}) {
  const { token } = generateAgentToken();
  const token_hash = await hashAgentToken(token);
  const mine = { user_id: OWNER, deck_id: "d", deck_version: V1 };
  const answer = (row: Row) => ({ verdict: "something_here", reason: "secret words", judged_at: "2026-12-26T00:00:00Z", ...row });
  const tables: Record<string, Row[]> = {
    mogmine_swipe_decks: (options.versions ?? [V1]).map((deck_version) => ({ ...mine, deck_version, card_count: options.count ?? 3 })),
    mogmine_swipe_cards: ["c3", "c1", "c2"].map((card_id) => ({ ...mine, card_id, card_order: Number(card_id[1]) })),
    mogmine_swipe_judgments: [
      ...answered.map((card_id) => answer({ ...mine, card_id })),
      answer({ ...mine, user_id: OTHER, card_id: "c3", reason: "not mine" }),
      answer({ ...mine, deck_version: V2, card_id: "c3", reason: "another version" }),
    ],
  };
  const audits: Row[] = [];
  const session = { access_token: "a", refresh_token: "r", expires_at: 4_102_444_800 };
  const deps = {
    env: { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" },
    admin: {
      from(table: string) {
        assert.doesNotMatch(table, /swipe/, "the service role must not read the deck");
        return {
          select: () => query([{ id: "tok", user_id: OWNER, scopes: options.scopes ?? ["read"], revoked_at: null, token_hash }]),
          update: () => query([]),
          insert: async (row: Row) => { audits.push(row); return { error: null }; },
        };
      },
      auth: { admin: {
        getUserById: async () => ({ data: { user: { email: "owner@example.test" } }, error: null }),
        generateLink: async () => ({ data: { properties: { hashed_token: "h" } }, error: null }),
      } },
    },
    anon: { auth: {
      verifyOtp: async () => ({ data: { session }, error: null }),
      refreshSession: async () => ({ data: null, error: { message: "none" } }),
    } },
    userClient: () => ({
      from: (table: string) => ({ select: () => query(tables[table], table === options.broken ? { message: "private detail" } : null) }),
      rpc: () => { throw new Error("no rpc"); },
    }),
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  } as unknown as AgentServerDeps;
  const get = async (search = "?deck_id=d", key: string | null = token) => {
    const res = await handleSwipeAnswersRequest(new Request(`https://mogmine.test/api/v1/swipe/answers${search}`, key ? { headers: { authorization: `Bearer ${key}` } } : {}), deps);
    return { status: res.status, text: await res.text() };
  };
  return { get, audits };
}

test("a finished deck gives this owner's answers to this version, in card order", async () => {
  const { get, audits } = await setup(["c2", "c3", "c1"]);
  const { status, text } = await get();
  const { data } = JSON.parse(text);
  assert.equal(status, 200);
  assert.deepEqual([data.deck_version, data.card_count, data.answered, data.finished], [V1, 3, 3, true]);
  assert.deepEqual(data.judgments.map((j: Row) => [j.card_id, j.reason]), [["c1", "secret words"], ["c2", "secret words"], ["c3", "secret words"]]);
  assert.equal(audits.length, 1);
  assert.doesNotMatch(JSON.stringify(audits), /secret words/);
});

test("a deck with a card left gives the count and nothing he said", async () => {
  const { status, text } = await (await setup(["c1", "c2"])).get();
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text).data, { deck_id: "d", deck_version: V1, card_count: 3, answered: 2, finished: false, judgments: null });
  assert.doesNotMatch(text, /secret words|something_here|c1/);
});

test("the answers so far come only when they are asked for", async () => {
  const { get } = await setup(["c2", "c1"]);
  const { data } = JSON.parse((await get("?deck_id=d&partial=1")).text);
  assert.deepEqual([data.answered, data.finished, data.judgments.map((j: Row) => j.card_id)], [2, false, ["c1", "c2"]]);
  assert.equal(JSON.parse((await get("?deck_id=d&partial=0")).text).data.judgments, null);
});

test("a missing key, a wrong key and a key without read scope get nothing", async () => {
  const { get } = await setup(["c1", "c2", "c3"]);
  assert.equal((await get("?deck_id=d", null)).status, 401);
  assert.equal((await get("?deck_id=d", generateAgentToken().token)).status, 401);
  assert.equal((await (await setup([], { scopes: [] })).get()).status, 403);
});

test("versions are never mixed or guessed between", async () => {
  const { get } = await setup(["c1", "c2", "c3"], { versions: [V1, V2] });
  assert.equal((await get()).status, 409);
  assert.equal(JSON.parse((await get(`?deck_id=d&version=${V1}`)).text).data.finished, true);
  assert.equal((await get("?deck_id=d&version=latest")).status, 400);
});

test("no deck id, an unknown deck, a half-seeded deck and a failed read are refused plainly", async () => {
  const { get } = await setup([]);
  assert.equal((await get("")).status, 400);
  assert.equal((await get("?deck_id=other")).status, 404);
  assert.equal((await (await setup([], { count: 4 })).get()).status, 409);
  for (const broken of ["mogmine_swipe_decks", "mogmine_swipe_cards", "mogmine_swipe_judgments"]) {
    const { status, text } = await (await setup(["c1", "c2", "c3"], { broken })).get();
    assert.equal(status, 503);
    assert.doesNotMatch(text, /private detail|secret words/);
  }
});

test("the route is in the API document as a read", () => {
  assert.equal((CONVERGENCE_OPENAPI_PATHS["/swipe/answers"] as { get: Row }).get["x-mogmine-scope"], "read");
});
