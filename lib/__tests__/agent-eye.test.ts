// docs/47: EYE agent API handler on fakes — auth scopes, submission
// validation, the answer read-back, revision appends, change notices, and
// the fail-closed unavailable when the prepared migration is absent
// (42P01). The in-memory store stands in for the mogmine_eye_* tables.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleEyeRequest } from "../agent/eye.ts";
import type { EyeCommand } from "../agent/eye.ts";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AdminLike, AgentQuery, AgentServerDeps, AnonAuthLike } from "../agent/server-auth.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";

const OWNER = "00000000-0000-4000-8000-00000000000a";
const ENV = { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" };
const TABLES = ["mogmine_eye_items", "mogmine_eye_answers", "mogmine_eye_revisions", "mogmine_eye_changes"];

type Row = Record<string, unknown>;
const store: Record<string, Row[]> = {};
let tableError: { code: string; message: string } | null = null;

function builder(table: string) {
  const filters: Record<string, unknown> = {};
  let orderSpec: { column: string; ascending: boolean } | null = null;
  let limitN: number | null = null;
  const run = (): { data: Row[] | null; error: { code: string; message: string } | null } => {
    if (tableError) return { data: null, error: tableError };
    let rows = (store[table] ?? []).filter((r) => Object.entries(filters).every(([c, v]) => r[c] === v));
    if (orderSpec) {
      const { column, ascending } = orderSpec;
      rows = [...rows].sort((a, b) => {
        const av = a[column] as string | number;
        const bv = b[column] as string | number;
        const cmp = av < bv ? -1 : av > bv ? 1 : 0;
        return ascending ? cmp : -cmp;
      });
    }
    if (limitN !== null) rows = rows.slice(0, limitN);
    return { data: rows, error: null };
  };
  const query = {
    eq(column: string, value: string) { filters[column] = value; return query; },
    order(column: string, options?: { ascending?: boolean }) {
      orderSpec = { column, ascending: options?.ascending !== false };
      return query;
    },
    limit(count: number) { limitN = count; return query; },
    maybeSingle() {
      const result = run();
      return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error });
    },
    then(onOk: (value: unknown) => unknown, onErr?: (error: unknown) => unknown) {
      return Promise.resolve(run()).then(onOk, onErr);
    },
  };
  return {
    select: () => query,
    insert: (row: Row) => {
      if (tableError) return Promise.resolve({ data: null, error: tableError });
      const pk = table === "mogmine_eye_items" || table === "mogmine_eye_changes"
        ? ["user_id", "id"]
        : ["user_id", "item_id", "revision"];
      const dupe = (store[table] ?? []).some((r) => pk.every((k) => r[k] === row[k]));
      if (dupe) return Promise.resolve({ data: null, error: { code: "23505", message: "duplicate key value" } });
      // The fake stands in for the migration's column defaults.
      const stored: Row = { created_at: "2026-12-18T12:00:00.000Z", ...row };
      if (table === "mogmine_eye_items") {
        Object.assign(stored, { status: "awaiting", seen_at: null, answered_at: null }, row);
      }
      (store[table] ??= []).push(stored);
      return Promise.resolve({ data: null, error: null });
    },
  };
}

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
  const audits: Row[] = [];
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
        insert: (row: Row) => { audits.push(row); return Promise.resolve({ error: null }); },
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
    userClient: () => ({ from: (table: string) => builder(table) }) as never,
    now: () => Date.now(),
  };
  return { deps, token };
}

async function call(
  deps: AgentServerDeps, token: string, method: string, command: EyeCommand,
  itemId: string | null, body?: unknown,
): Promise<{ status: number; json: { ok: boolean; data?: Record<string, unknown>; error?: { code: string; reason?: string } } }> {
  const path = itemId ? `/api/v1/eye/${itemId}` : "/api/v1/eye";
  const res = await handleEyeRequest(new Request(`https://example.test${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), command, itemId, { deps });
  return { status: res.status, json: await res.json() };
}

const SUBMIT = {
  id: "w4-pick", agent: "Tappy", category: "definition_pick", priority: "blocking",
  question: "Which 8 p.m. reversal definition?",
  options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
};

beforeEach(() => {
  __resetAgentSessionCache();
  for (const table of TABLES) store[table] = [];
  tableError = null;
});

test("the API is off without agent deps", async () => {
  const res = await handleEyeRequest(new Request("https://example.test/api/v1/eye"), "list", null, { deps: null });
  assert.equal(res.status, 503);
});

test("submit then read back: the queue shows the question awaiting judgment", async () => {
  const { deps, token } = await makeDeps();
  const posted = await call(deps, token, "POST", "submit", null, SUBMIT);
  assert.equal(posted.status, 200);
  assert.equal(posted.json.data?.id, "w4-pick");
  const listed = await call(deps, token, "GET", "list", null);
  assert.equal(listed.status, 200);
  assert.equal(listed.json.data?.awaitingJudgment, 1);
  assert.equal(listed.json.data?.unseen, 1);
  const items = listed.json.data?.items as { id: string; priority: string }[];
  assert.equal(items[0].id, "w4-pick");
  assert.equal(items[0].priority, "blocking");
});

test("a bad category is a 422 and a duplicate id is a 409", async () => {
  const { deps, token } = await makeDeps();
  const bad = await call(deps, token, "POST", "submit", null, { ...SUBMIT, category: "vibes" });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.error?.reason, "invalid_item");
  assert.equal((await call(deps, token, "POST", "submit", null, SUBMIT)).status, 200);
  const dupe = await call(deps, token, "POST", "submit", null, SUBMIT);
  assert.equal(dupe.status, 409);
});

test("his answer (written by the page) reads back folded with its label", async () => {
  const { deps, token } = await makeDeps();
  await call(deps, token, "POST", "submit", null, SUBMIT);
  // The page writes answers under his session; simulate the stored rows.
  store.mogmine_eye_answers.push({
    user_id: OWNER, item_id: "w4-pick", revision: 1, choice: "b", free_text: null,
    explanation: "B matches how the move actually starts.", assistance: "independent",
    created_at: "2026-12-18T13:00:00.000Z",
  });
  const shown = await call(deps, token, "GET", "show", "w4-pick");
  assert.equal(shown.status, 200);
  const item = shown.json.data?.item as { answer: { choiceLabel: string; assistance: string } };
  assert.equal(item.answer.choiceLabel, "B");
  assert.equal(item.answer.assistance, "independent");
  const missing = await call(deps, token, "GET", "show", "nope");
  assert.equal(missing.status, 404);
});

test("revisions append in order and refuse unknown items", async () => {
  const { deps, token } = await makeDeps();
  await call(deps, token, "POST", "submit", null, SUBMIT);
  const first = await call(deps, token, "POST", "revise", "w4-pick", { agent: "Tappy", body: "Detect now uses B.", ref: "mogmech#7" });
  assert.equal(first.status, 200);
  assert.equal(first.json.data?.revision, 1);
  const second = await call(deps, token, "POST", "revise", "w4-pick", { agent: "Tappy", body: "Detect results filed." });
  assert.equal(second.json.data?.revision, 2);
  const orphan = await call(deps, token, "POST", "revise", "ghost", { agent: "Tappy", body: "Hello?" });
  assert.equal(orphan.status, 404);
});

test("change notices post to the board and must link to a real item", async () => {
  const { deps, token } = await makeDeps();
  await call(deps, token, "POST", "submit", null, SUBMIT);
  const posted = await call(deps, token, "POST", "postChange", null, {
    id: "chg-1", agent: "Tappy", title: "Detect uses definition B",
    refKind: "pr", ref: "mogmech#7", eyeItemId: "w4-pick",
  });
  assert.equal(posted.status, 200);
  const bogus = await call(deps, token, "POST", "postChange", null, {
    id: "chg-2", agent: "Tappy", title: "Ghost link", eyeItemId: "ghost",
  });
  assert.equal(bogus.status, 404);
  const board = await call(deps, token, "GET", "changes", null);
  const changes = board.json.data?.changes as { id: string; eyeItemId: string }[];
  assert.equal(changes.length, 1);
  assert.equal(changes[0].eyeItemId, "w4-pick");
});

test("read-back: a correction past the old global 1000-row window still governs (Astra case 1)", async () => {
  const { deps, token } = await makeDeps();
  await call(deps, token, "POST", "submit", null, { ...SUBMIT, id: "busy" });
  await call(deps, token, "POST", "submit", null, SUBMIT);
  // 1001 answers on the busy item fill the old global oldest-first
  // window; his correction on w4-pick is stored after all of them.
  for (let revision = 1; revision <= 1001; revision += 1) {
    store.mogmine_eye_answers.push({
      user_id: OWNER, item_id: "busy", revision, choice: "a", free_text: null,
      explanation: null, assistance: "unknown",
      created_at: new Date(Date.UTC(2026, 11, 18, 0, 0, revision)).toISOString(),
    });
  }
  store.mogmine_eye_answers.push({
    user_id: OWNER, item_id: "w4-pick", revision: 1, choice: "b", free_text: null,
    explanation: "The correction.", assistance: "independent",
    created_at: "2026-12-18T23:59:00.000Z",
  });
  const listed = await call(deps, token, "GET", "list", null);
  assert.equal(listed.status, 200);
  const items = listed.json.data?.items as {
    id: string; answer: { revision: number; choice: string } | null; answerCount: number; answersTruncated: boolean;
  }[];
  const pick = items.find((i) => i.id === "w4-pick");
  assert.equal(pick?.answer?.choice, "b");
  const busy = items.find((i) => i.id === "busy");
  assert.equal(busy?.answer?.revision, 1001);
  assert.equal(busy?.answersTruncated, true);
});

test("read-back: an item with 201 answers shows revision 201 in detail (Astra case 2)", async () => {
  const { deps, token } = await makeDeps();
  await call(deps, token, "POST", "submit", null, SUBMIT);
  for (let revision = 1; revision <= 201; revision += 1) {
    store.mogmine_eye_answers.push({
      user_id: OWNER, item_id: "w4-pick", revision, choice: revision === 201 ? "b" : "a",
      free_text: null, explanation: null, assistance: "unknown",
      created_at: new Date(Date.UTC(2026, 11, 18, 0, 0, revision)).toISOString(),
    });
  }
  const shown = await call(deps, token, "GET", "show", "w4-pick");
  assert.equal(shown.status, 200);
  const item = shown.json.data?.item as { answer: { revision: number; choice: string }; answersTruncated: boolean };
  assert.equal(item.answer.revision, 201);
  assert.equal(item.answer.choice, "b");
  assert.equal(item.answersTruncated, true);
});

test("a read-only key cannot submit, and a missing table fails closed as unavailable", async () => {
  const readOnly = await makeDeps(["read"]);
  const refused = await call(readOnly.deps, readOnly.token, "POST", "submit", null, SUBMIT);
  assert.equal(refused.status, 403);
  const { deps, token } = await makeDeps();
  tableError = { code: "42P01", message: "relation \"mogmine_eye_items\" does not exist" };
  const listed = await call(deps, token, "GET", "list", null);
  assert.equal(listed.status, 503);
  assert.equal(listed.json.error?.code, "unavailable");
});
