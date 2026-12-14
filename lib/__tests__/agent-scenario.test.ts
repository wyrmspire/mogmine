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
  const tables = new Map<string, Record<string, unknown>[]>();
  let tableError: { code: string; message: string } | null = null;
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
      from: (table: string) => ({
        select: () => ({
          eq: (column: string, value: string) => ({
            maybeSingle: () => Promise.resolve(tableError
              ? { data: null, error: tableError }
              : { data: (tables.get(table) ?? []).find((row) => row[column] === value) ?? null, error: null }),
            order: (orderColumn: string, options?: { ascending?: boolean }) => ({
              limit: (count: number) => Promise.resolve(tableError
                ? { data: null, error: tableError }
                : { data: (tables.get(table) ?? [])
                    .filter((row) => row[column] === value)
                    .sort((a, b) => (options?.ascending === false ? -1 : 1)
                      * (Number(a[orderColumn]) - Number(b[orderColumn])))
                    .slice(0, count), error: null }),
            }),
          }),
          order: () => ({
            limit: (count: number) => Promise.resolve(tableError
              ? { data: null, error: tableError }
              : { data: [...(tables.get(table) ?? [])].reverse().slice(0, count), error: null }),
          }),
        }),
        insert: (row: Record<string, unknown>) => {
          if (tableError) return Promise.resolve({ data: null, error: tableError });
          const rows = tables.get(table) ?? [];
          const key = String(row.id ?? row.scenario_id);
          if (rows.some((r) => String(r.id ?? r.scenario_id) === key)) {
            return Promise.resolve({ data: null, error: { code: "23505", message: "duplicate key" } });
          }
          rows.push(structuredClone(row));
          tables.set(table, rows);
          return Promise.resolve({ data: null, error: null });
        },
      }),
      rpc: (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return Promise.resolve(rpcResult);
      },
    }) as never,
    now: () => Date.parse("2026-12-13T21:53:00.000Z"),
  };
  return {
    deps, token, rpcCalls, audits, tables,
    setRpc: (r: RpcResult) => { rpcResult = r; },
    setTableError: (e: { code: string; message: string } | null) => { tableError = e; },
  };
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

function get(path: string, token: string | null): Request {
  return new Request(`https://mogmine.test${path}`, {
    method: "GET",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function exportEnvelope(blindExtra: Record<string, unknown> = {}) {
  const blind = { decision_id: "dec-1", status: "pass", ...blindExtra };
  const reveal = { decision_id: "dec-1", outcome: "traded_target" };
  return {
    schemaVersion: 1, kind: "mogmine.scenario-export", visibility: "private",
    policyVersion: "mech-replay-v2", decisionId: "dec-1",
    blind, blindSha256: canonicalSha256(blind),
    reveal, revealSha256: canonicalSha256(reveal),
  };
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

test("import stores blind and seal in separate rows; show returns the blind card only", async () => {
  const { deps, token, tables } = await makeDeps();
  const envelope = exportEnvelope();
  const res = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, envelope), "import", "scn-1", { deps });
  assert.equal(res.status, 200);
  const body = await res.json() as { data: Record<string, unknown> };
  assert.equal(body.data.replayed, false);
  assert.equal(body.data.currentRevision, 0);
  assert.equal(body.data.blindSha256, envelope.blindSha256);
  assert.equal(body.data.revealSha256, envelope.revealSha256);
  assert.equal(body.data.sealReplayed, false);
  assert.doesNotMatch(JSON.stringify(body), /traded_target/);
  assert.equal(tables.get("mogmine_scenarios")?.length, 1);
  assert.equal(tables.get("mogmine_scenario_reveals")?.length, 1);
  assert.equal("reveal" in (tables.get("mogmine_scenarios")![0]), false);

  const shown = await handleScenarioRequest(get("/api/v1/scenario/scn-1", token), "show", "scn-1", { deps });
  assert.equal(shown.status, 200);
  const shownBody = await shown.json() as { data: { card: Record<string, unknown>; currentRevision: number } };
  assert.deepEqual(shownBody.data.card.blind, envelope.blind);
  assert.equal(shownBody.data.card.id, "scn-1");
  assert.equal(shownBody.data.currentRevision, 0);
  assert.doesNotMatch(JSON.stringify(shownBody), /traded_target|outcome/);
});

test("import replays the same envelope, conflicts on a different blind record, refuses a leaked export", async () => {
  const { deps, token, tables } = await makeDeps();
  const envelope = exportEnvelope();
  await handleScenarioRequest(post("/api/v1/scenario/scn-1/import", token, envelope), "import", "scn-1", { deps });
  const replay = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, envelope), "import", "scn-1", { deps });
  assert.equal(replay.status, 200);
  const replayData = (await replay.json() as { data: Record<string, unknown> }).data;
  assert.equal(replayData.replayed, true);
  // A pre-existing seal cannot be re-read (insert-only), so the receipt must
  // not claim the incoming reveal pin as stored — null + sealReplayed.
  assert.equal(replayData.sealReplayed, true);
  assert.equal(replayData.revealSha256, null);
  assert.equal(replayData.blindSha256, envelope.blindSha256);

  // Same blind, different reveal: still a replay, stored seal untouched, and
  // the receipt never echoes the new envelope's reveal pin.
  const resealedReveal = { decision_id: "dec-1", outcome: "stopped_out" };
  const resealed = {
    ...envelope, reveal: resealedReveal, revealSha256: canonicalSha256(resealedReveal),
  };
  const reseal = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, resealed), "import", "scn-1", { deps });
  assert.equal(reseal.status, 200);
  const resealData = (await reseal.json() as { data: Record<string, unknown> }).data;
  assert.equal(resealData.replayed, true);
  assert.equal(resealData.sealReplayed, true);
  assert.equal(resealData.revealSha256, null);
  const storedSeals = tables.get("mogmine_scenario_reveals")!;
  assert.equal(storedSeals.length, 1);
  assert.equal(storedSeals[0].reveal_sha256, envelope.revealSha256);

  const other = exportEnvelope({ status: "different" });
  const conflict = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, other), "import", "scn-1", { deps });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json() as { error: { reason: string } }).error.reason, "scenario_conflict");

  const leaked = exportEnvelope({ outcome: "traded_target" });
  const refused = await handleScenarioRequest(
    post("/api/v1/scenario/scn-2/import", token, leaked), "import", "scn-2", { deps });
  assert.equal(refused.status, 422);
  assert.equal((await refused.json() as { error: { reason: string } }).error.reason, "invalid_export");
});

test("show 404s an unknown id, read scope may show but not import, tampered blind fails closed", async () => {
  const { deps, token, tables } = await makeDeps();
  const missing = await handleScenarioRequest(get("/api/v1/scenario/nope", token), "show", "nope", { deps });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json() as { error: { reason: string } }).error.reason, "scenario_not_found");

  await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, exportEnvelope()), "import", "scn-1", { deps });
  const readOnly = await makeDeps(["read"]);
  // Same tables are not shared across deps; scope is what is under test here.
  const deniedImport = await handleScenarioRequest(
    post("/api/v1/scenario/scn-9/import", readOnly.token, exportEnvelope()), "import", "scn-9", { deps: readOnly.deps });
  assert.equal(deniedImport.status, 403);
  const allowedShow = await handleScenarioRequest(
    get("/api/v1/scenario/scn-9", readOnly.token), "show", "scn-9", { deps: readOnly.deps });
  assert.equal(allowedShow.status, 404); // reached the handler: read scope suffices for GET

  const row = tables.get("mogmine_scenarios")![0];
  row.blind = { decision_id: "dec-1", status: "tampered" };
  const tampered = await handleScenarioRequest(get("/api/v1/scenario/scn-1", token), "show", "scn-1", { deps });
  assert.equal(tampered.status, 503);
  assert.equal((await tampered.json() as { error: { reason: string } }).error.reason, "blind_sha_mismatch");
});

test("missing scenario tables (migration not applied) fail closed 503 on import and show", async () => {
  const { deps, token, setTableError } = await makeDeps();
  setTableError({ code: "PGRST205", message: "table not found in schema cache" });
  const imported = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, exportEnvelope()), "import", "scn-1", { deps });
  assert.equal(imported.status, 503);
  const shown = await handleScenarioRequest(get("/api/v1/scenario/scn-1", token), "show", "scn-1", { deps });
  assert.equal(shown.status, 503);
  assert.doesNotMatch(await shown.text(), /traded_target/);
});

test("list is the read-only inbox: identity + awaiting state, no blind or outcome bytes", async () => {
  const { deps, token, setTableError } = await makeDeps();
  const empty = await handleScenarioRequest(get("/api/v1/scenario", token), "list", null, { deps });
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json() as { data: unknown }).data, { items: [], awaitingJudgment: 0 });

  await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/import", token, exportEnvelope()), "import", "scn-1", { deps });
  const readOnly = await makeDeps(["read"]);
  const denied = await handleScenarioRequest(
    get("/api/v1/scenario?limit=0", token), "list", null, { deps });
  assert.equal(denied.status, 422);
  assert.equal(readOnly.token.length > 0, true);

  const listed = await handleScenarioRequest(get("/api/v1/scenario?limit=10", token), "list", null, { deps });
  assert.equal(listed.status, 200);
  const body = await listed.json() as { data: { items: Record<string, unknown>[]; awaitingJudgment: number } };
  assert.equal(body.data.awaitingJudgment, 1);
  assert.equal(body.data.items.length, 1);
  assert.equal(body.data.items[0].id, "scn-1");
  assert.equal(body.data.items[0].awaitingJudgment, true);
  assert.equal(body.data.items[0].currentRevision, 0);
  assert.equal("blind" in body.data.items[0], false);
  assert.doesNotMatch(JSON.stringify(body), /traded_target|outcome/);

  setTableError({ code: "PGRST205", message: "table not found in schema cache" });
  const unavailable = await handleScenarioRequest(get("/api/v1/scenario", token), "list", null, { deps });
  assert.equal(unavailable.status, 503);
});

test("review appends the route-form payload through the gate RPC; empty refused pre-RPC", async () => {
  const { deps, token, rpcCalls, setRpc } = await makeDeps();
  setRpc({ data: [{ revision: 3, payload_sha256: "c".repeat(64), replayed: false }], error: null });
  const pin = "b".repeat(64);
  const res = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/review", token, {
      requestId: "rev-1", expectedRevision: 2, responseRevision: 1,
      revealSha256: pin, verdict: "take-again", note: "dip held",
    }), "review", "scn-1", { deps });
  assert.equal(res.status, 200);
  const payload = { response_revision: 1, reveal_sha256: pin, note: "dip held", verdict: "take-again" };
  assert.equal(rpcCalls[0].args.p_kind, "review");
  assert.deepEqual(rpcCalls[0].args.p_payload, payload);
  assert.equal(rpcCalls[0].args.p_payload_sha256, canonicalSha256(payload));
  const empty = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/review", token, {
      requestId: "rev-2", expectedRevision: 3, responseRevision: 1, revealSha256: pin,
    }), "review", "scn-1", { deps });
  assert.equal(empty.status, 422);
  assert.equal((await empty.json() as { error: { reason: string } }).error.reason, "bad_review");
  assert.equal(rpcCalls.length, 1, "empty review never reaches the RPC");
});

test("record reads back the folded call, correction, review (read scope); unknown 404, malformed fails closed", async () => {
  const { deps, token, tables } = await makeDeps(["read"]);
  const pin = "b".repeat(64);
  tables.set("mogmine_scenarios", [{ id: "scn-1", current_revision: 3 }]);
  tables.set("mogmine_scenario_revisions", [
    { scenario_id: "scn-1", revision: 2, kind: "response",
      payload: { action: "wait", note: "too extended after all", corrects_revision: 1 },
      created_at: "2026-12-14T00:02:00.000Z" },
    { scenario_id: "scn-1", revision: 1, kind: "response",
      payload: { action: "long", note: "dip into shelf",
        geometry: { entry: 6800, stop: 6785, target: 6820, tick: 0.25 } },
      created_at: "2026-12-14T00:01:00.000Z" },
    { scenario_id: "scn-1", revision: 3, kind: "review",
      payload: { response_revision: 1, reveal_sha256: pin, verdict: "pass-next-time", note: "chased it" },
      created_at: "2026-12-14T00:03:00.000Z" },
  ]);
  const res = await handleScenarioRequest(
    get("/api/v1/scenario/scn-1/record", token), "record", "scn-1", { deps });
  assert.equal(res.status, 200);
  const body = await res.json() as { data: { currentRevision: number;
    record: { entries: { headline: string }[]; latestCall: string; latestVerdict: string } } };
  assert.equal(body.data.currentRevision, 3);
  assert.deepEqual(body.data.record.entries.map((e) => e.headline),
    ["Long", "Correction — wait", "Review — pass next time"]);
  assert.equal(body.data.record.latestCall, "wait");
  assert.equal(body.data.record.latestVerdict, "pass-next-time");
  assert.doesNotMatch(JSON.stringify(body), /traded_target|outcome/);

  const missing = await handleScenarioRequest(
    get("/api/v1/scenario/nope/record", token), "record", "nope", { deps });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json() as { error: { reason: string } }).error.reason,
    "scenario_not_found");

  // Head says 3, chain holds 2: partial record never presents as whole.
  tables.set("mogmine_scenario_revisions",
    (tables.get("mogmine_scenario_revisions") ?? []).slice(0, 2));
  const partial = await handleScenarioRequest(
    get("/api/v1/scenario/scn-1/record", token), "record", "scn-1", { deps });
  assert.equal(partial.status, 503);
  assert.equal((await partial.json() as { error: { reason: string } }).error.reason,
    "record_incomplete");
});

test("note appends the attributed research payload through the gate RPC; unattributed refused pre-RPC", async () => {
  const { deps, token, rpcCalls, setRpc } = await makeDeps();
  setRpc({ data: [{ revision: 4, payload_sha256: "c".repeat(64), replayed: false }], error: null });
  const pin = "b".repeat(64);
  const res = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/note", token, {
      requestId: "note-1", expectedRevision: 3, responseRevision: 1,
      revealSha256: pin, author: "Tappy", note: "try the band stop",
    }), "note", "scn-1", { deps });
  assert.equal(res.status, 200);
  const payload = { author: "Tappy", response_revision: 1, reveal_sha256: pin, note: "try the band stop" };
  assert.equal(rpcCalls[0].args.p_kind, "note");
  assert.deepEqual(rpcCalls[0].args.p_payload, payload);
  assert.equal(rpcCalls[0].args.p_payload_sha256, canonicalSha256(payload));
  const anon = await handleScenarioRequest(
    post("/api/v1/scenario/scn-1/note", token, {
      requestId: "note-2", expectedRevision: 4, responseRevision: 1,
      revealSha256: pin, note: "unattributed",
    }), "note", "scn-1", { deps });
  assert.equal(anon.status, 422);
  assert.equal((await anon.json() as { error: { reason: string } }).error.reason, "bad_note");
  assert.equal(rpcCalls.length, 1, "unattributed note never reaches the RPC");
});
