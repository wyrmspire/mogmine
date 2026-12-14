// docs/44: scenario answer/reveal API handler on fakes — auth (write scope),
// body validation mirroring the CLI payload, gate RPC mapping, and the
// answer-before-reveal refusal. The RPC fake stands in for the docs/43
// migration; the handler must fail closed when it is absent.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleScenarioRequest } from "../agent/scenario.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { canonicalSha256 } from "../scenario/persistence.ts";

const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV = { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" };

interface RpcCall { fn: string; args: Record<string, unknown> }
type RpcResult = { data: unknown; error: { code?: string; message: string } | null };

function chain(run: (filters: Record<string, string>) => unknown): AgentQuery {
  const filters: Record<string, string> = {};
  const query = {
    eq(column: string, value: string) { filters[column] = value; return query; },
    maybeSingle() { return Promise.resolve(run(filters)); },
    then(onOk: (value: unknown) => unknown, onErr?: (error: unknown) => unknown) {
      return Promise.resolve(run(filters)).then(onOk, onErr);
    },
  };
  return query as unknown as AgentQuery;
}

async function makeDeps(scopes: string[] = ["read", "write"]) {
  const { token } = generateAgentToken();
  const hash = await hashAgentToken(token);
  const rpcCalls: RpcCall[] = [];
  const audits: Record<string, unknown>[] = [];
  let rpcResult: RpcResult = { data: null, error: { message: "unset" } };
  const admin = {
    from(table: string) {
      if (table === "mogmine_agent_tokens") {
        return {
          select: () => chain((f) => ({
            data: f.token_hash === hash ? { id: "tok-1", user_id: OWNER, scopes, revoked_at: null } : null,
            error: null,
          })),
          update: () => chain(() => ({ data: null, error: null })),
          insert: () => Promise.resolve({ error: null }),
        };
      }
      return {
        select: () => { throw new Error(`service role must not read ${table}`); },
        update: () => { throw new Error(`service role must not update ${table}`); },
        insert: (row: Record<string, unknown>) => { audits.push(row); return Promise.resolve({ error: null }); },
      };
    },
    auth: {
      admin: {
        getUserById: (id: string) => Promise.resolve({ data: { user: { email: `${id}@owner.test` } }, error: null }),
        generateLink: ({ email }: { email: string }) =>
          Promise.resolve({ data: { properties: { hashed_token: `hashed:${email}` } }, error: null }),
      },
    },
  } as unknown as AdminLike;
  const anon = {
    auth: {
      verifyOtp: () => Promise.resolve({
        data: { session: { access_token: "access-1", refresh_token: "refresh-1", expires_at: 4_102_444_800 } },
        error: null,
      }),
      refreshSession: () => Promise.resolve({ data: null, error: { message: "no refresh in test" } }),
    },
  } as unknown as AnonAuthLike;
  const deps: AgentServerDeps = {
    env: ENV,
    admin,
    anon,
    userClient: () => ({
      from: () => { throw new Error("scenario handler must not touch tables directly"); },
      rpc: (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return Promise.resolve(rpcResult);
      },
    }) as never,
    now: () => Date.parse("2026-12-13T21:53:00.000Z"),
  };
  return { deps, token, rpcCalls, audits, setRpc: (r: RpcResult) => { rpcResult = r; } };
}

function post(path: string, token: string | null, body?: unknown): Request {
  return new Request(`https://mogmine.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => __resetAgentSessionCache());

test("off switch and auth: no deps 503, no key 401, read-only key 403 on POST", async () => {
  const off = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", null), "reveal", "scn-1", { deps: null });
  assert.equal(off.status, 503);
  const { deps, token } = await makeDeps();
  const anon = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", null), "reveal", "scn-1", { deps });
  assert.equal(anon.status, 401);
  const readOnly = await makeDeps(["read"]);
  const denied = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/answer", readOnly.token, { action: "long", requestId: "r1", expectedRevision: 0 }),
    "answer", "scn-1", { deps: readOnly.deps });
  assert.equal(denied.status, 403);
  assert.ok(token.length > 0);
});

test("answer appends the exact CLI payload through the gate RPC", async () => {
  const { deps, token, rpcCalls, audits, setRpc } = await makeDeps();
  setRpc({ data: [{ revision: 2, payload_sha256: "a".repeat(64), replayed: false }], error: null });
  const geometry = { entry: 6800, stop: 6785, target: 6820, tick: 0.25 };
  const res = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/answer", token, {
      action: "long", requestId: "req-2", expectedRevision: 1,
      note: "correction: wider stop", geometry, correctsRevision: 1,
    }),
    "answer", "scn-1", { deps });
  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean; data: Record<string, unknown> };
  assert.equal(body.data.revision, 2);
  assert.equal(body.data.correctsRevision, 1);
  assert.deepEqual(body.data.geometry, geometry);
  assert.ok(body.data.readout);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, "mogmine_scenario_append_revision");
  const payload = { action: "long", note: "correction: wider stop", geometry, corrects_revision: 1 };
  assert.deepEqual(rpcCalls[0].args.p_payload, payload);
  assert.equal(rpcCalls[0].args.p_payload_sha256, canonicalSha256(payload));
  assert.equal(rpcCalls[0].args.p_kind, "response");
  assert.equal(audits.at(-1)?.record_type, "scenario");
});

test("answer validation refuses before any RPC: bad action, geometry on wait, crossing, off-tick", async () => {
  const { deps, token, rpcCalls } = await makeDeps();
  const cases: [unknown, string][] = [
    [{ action: "buy", requestId: "r", expectedRevision: 0 }, "bad_action"],
    [{ action: "long", expectedRevision: 0 }, "missing_request_id"],
    [{ action: "long", requestId: "r", expectedRevision: -1 }, "bad_expected_revision"],
    [{ action: "wait", requestId: "r", expectedRevision: 0, geometry: { entry: 1, stop: 0.5, target: 2 } }, "bad_geometry"],
    [{ action: "long", requestId: "r", expectedRevision: 0, geometry: { entry: 6800, stop: 6810, target: 6820 } }, "bad_geometry"],
    [{ action: "long", requestId: "r", expectedRevision: 0, geometry: { entry: 6800.1, stop: 6785, target: 6820 } }, "bad_geometry"],
  ];
  for (const [body, reason] of cases) {
    const res = await handleScenarioRequest(post("/api/v1/scenario/scn-1/answer", token, body), "answer", "scn-1", { deps });
    assert.equal(res.status, 422, reason);
    const parsed = await res.json() as { error: { reason: string } };
    assert.equal(parsed.error.reason, reason);
  }
  assert.equal(rpcCalls.length, 0);
});

test("gate conflicts keep their specific reason: revision_conflict and request_id_reused", async () => {
  const { deps, token, setRpc } = await makeDeps();
  for (const [code, reason] of [["40001", "revision_conflict"], ["23505", "request_id_reused"]] as const) {
    setRpc({ data: null, error: { code, message: "conflict in db" } });
    const res = await handleScenarioRequest(
      post("/api/v1/scenario/scn-1/answer", token, { action: "no-trade", requestId: "r", expectedRevision: 0 }),
      "answer", "scn-1", { deps });
    assert.equal(res.status, 409);
    const parsed = await res.json() as { error: { code: string; reason: string } };
    assert.equal(parsed.error.code, "conflict");
    assert.equal(parsed.error.reason, reason);
  }
});

test("reveal before a durable answer is 403 answer_required with no outcome bytes", async () => {
  const { deps, token, setRpc } = await makeDeps();
  setRpc({ data: null, error: { code: "42501", message: "answer_required: no response revision" } });
  const res = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", token), "reveal", "scn-1", { deps });
  assert.equal(res.status, 403);
  const text = await res.text();
  assert.match(text, /answer_required/);
  assert.doesNotMatch(text, /outcome/);
});

test("reveal returns the sealed outcome after re-pinning; a tampered seal fails closed", async () => {
  const { deps, token, setRpc } = await makeDeps();
  const reveal = { decision_id: "dec-1", outcome: "traded_target" };
  setRpc({ data: [{ reveal, reveal_sha256: canonicalSha256(reveal), response_revision: 1 }], error: null });
  const res = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", token), "reveal", "scn-1", { deps });
  assert.equal(res.status, 200);
  const body = await res.json() as { data: Record<string, unknown> };
  assert.deepEqual(body.data.reveal, reveal);
  assert.equal(body.data.responseRevision, 1);

  setRpc({ data: [{ reveal, reveal_sha256: "b".repeat(64), response_revision: 1 }], error: null });
  const tampered = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", token), "reveal", "scn-1", { deps });
  assert.equal(tampered.status, 503);
  assert.doesNotMatch(await tampered.text(), /traded_target/);
});

test("missing RPC (migration not applied) is 503 unavailable, never a leak", async () => {
  const { deps, token, setRpc } = await makeDeps();
  setRpc({ data: null, error: { code: "PGRST202", message: "function not found in schema cache" } });
  const res = await handleScenarioRequest(post("/api/v1/scenario/scn-1/reveal", token), "reveal", "scn-1", { deps });
  assert.equal(res.status, 503);
  const parsed = await res.json() as { error: { code: string; reason: string } };
  assert.equal(parsed.error.code, "unavailable");
  assert.equal(parsed.error.reason, "rpc_failed");
});
