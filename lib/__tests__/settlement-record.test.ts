import test from "node:test";
import assert from "node:assert/strict";
import { parseRecordSettlementBody } from "../agent/settlement-record.ts";

test("record settlement validation accepts a quarter tick and rejects bad dates/prices", () => {
  assert.equal(parseRecordSettlementBody({ symbol: "MES", session_date: "2026-11-23", price: 7190 }).ok, true);
  assert.equal(parseRecordSettlementBody({ symbol: "MES", session_date: "2026-02-30", price: 7190 }).ok, false);
  assert.equal(parseRecordSettlementBody({ symbol: "MES", session_date: "2026-11-23", price: 7190.1 }).ok, false);
});

// ---- Coordinator-added handler coverage (Wave 24 Lane B) -----------------------------------------
import { handleRecordSettlementRequest } from "../agent/settlement-record.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { createRateLimiter } from "../agent/http.ts";
import type { AgentServerDeps, AdminLike, AnonAuthLike, AgentQuery } from "../agent/server-auth.ts";
import type { SettlementStore, StoredSettlement } from "../market-data/settlement-store.ts";

const OWNER_ID = "00000000-0000-4000-8000-00000000000a";
const NOW = Date.parse("2026-11-24T20:00:00.000Z");

function chain(run: (filters: Record<string, string>) => unknown): AgentQuery {
  const filters: Record<string, string> = {};
  const query = {
    eq(col: string, val: string) { filters[col] = val; return query; },
    maybeSingle() { return Promise.resolve(run(filters)); },
    then(onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) { return Promise.resolve(run(filters)).then(onOk, onErr); },
  };
  return query as unknown as AgentQuery;
}

function makeDeps() {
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
      return { select: () => chain(() => ({ data: null, error: null })), update: () => chain(() => ({ data: null, error: null })), insert: () => Promise.resolve({ error: null }) };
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
      verifyOtp: async () => ({ data: { session: { access_token: "acc-1", refresh_token: "ref-1", expires_at: Math.floor((NOW + 3_600_000) / 1000) } }, error: null }),
      refreshSession: async () => ({ data: { session: null }, error: { message: "unused" } }),
    },
  } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = {
    env: { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" },
    admin,
    anon,
    userClient: () => ({ from: () => chain(() => ({ data: null, error: null })), rpc: async () => ({ data: null, error: null }) }) as never,
    now: () => NOW,
  };
  return { deps, tokens };
}

async function authedRequest(scopes: string[]) {
  const { deps, tokens } = makeDeps();
  const raw = generateAgentToken().token;
  tokens.set(await hashAgentToken(raw), { id: "tok-1", user_id: OWNER_ID, scopes, revoked_at: null });
  const limiter = createRateLimiter({ limit: 120, windowMs: 60_000, now: () => NOW });
  const req = (body: unknown) => new Request("https://example.test/api/v1/market/settlements", {
    method: "POST",
    headers: { authorization: `Bearer ${raw}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { deps, limiter, req };
}

test("record settlement writes a trader_stated row for the token owner", async () => {
  const written: StoredSettlement[] = [];
  const store: SettlementStore = { getSettlements: async () => [], putSettlement: async (row) => { written.push(row); } };
  const { deps, limiter, req } = await authedRequest(["write"]);
  const res = await handleRecordSettlementRequest(req({ symbol: "MES", session_date: "2026-11-20", price: 7190 }), { deps, limiter, store, now: () => NOW });
  assert.equal(res.status, 200);
  assert.equal(written.length, 1);
  assert.equal(written[0].source, "trader_stated");
  assert.equal(written[0].statedBy, OWNER_ID);
  assert.equal(written[0].settle, 7190);
  assert.equal(written[0].symbol, "MES=F");
  assert.equal(written[0].sessionDate, "2026-11-20");
});

test("record settlement refuses a read-only key and reports 503 when storage is not enabled", async () => {
  const readOnly = await authedRequest(["read"]);
  const forbidden = await handleRecordSettlementRequest(readOnly.req({ symbol: "MES", session_date: "2026-11-20", price: 7190 }), { deps: readOnly.deps, limiter: readOnly.limiter, store: null, now: () => NOW });
  assert.equal(forbidden.status, 403);

  const write = await authedRequest(["write"]);
  const noStore = await handleRecordSettlementRequest(write.req({ symbol: "MES", session_date: "2026-11-20", price: 7190 }), { deps: write.deps, limiter: write.limiter, store: null, now: () => NOW });
  assert.equal(noStore.status, 503);

  const failingStore: SettlementStore = { getSettlements: async () => [], putSettlement: async () => { throw new Error("settlement storage is not enabled (migration pending)"); } };
  const notEnabled = await handleRecordSettlementRequest(write.req({ symbol: "MES", session_date: "2026-11-20", price: 7190 }), { deps: write.deps, limiter: write.limiter, store: failingStore, now: () => NOW });
  assert.equal(notEnabled.status, 503);
});
