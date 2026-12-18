// Dev-mode sign-in override (lib/auth/dev-login.ts): the gates are the feature. Disabled, unconfigured,
// or wrong key must all answer 404 (never 401, never a redirect); the right key mints a session for the
// CONFIGURED owner only — user ids and emails in the request are ignored — and the use is logged without
// the key ever appearing in the log.
import test from "node:test";
import assert from "node:assert/strict";
import { devLoginConfig, devLoginKeyMatches, handleDevLogin } from "../auth/dev-login.ts";
import type { DevLoginDeps, DevLoginEnv } from "../auth/dev-login.ts";

const OWNER = "7900dd36-3527-4405-b92e-a52ab103b950";
const KEY = "test-key-that-is-long-and-secret";
const ENV: DevLoginEnv = {
  enabled: "true",
  key: KEY,
  userId: OWNER,
  url: "https://example.supabase.co",
  anonKey: "anon",
  serviceKey: "service",
};
const NOW = new Date("2026-12-18T14:20:00.000Z");

function makeDeps(env: DevLoginEnv, opts: { linkError?: boolean } = {}) {
  const calls = { getUserById: [] as string[], generateLink: [] as string[], verifyOtp: [] as string[] };
  const logs: string[] = [];
  const deps: DevLoginDeps = {
    env,
    admin: {
      auth: {
        admin: {
          getUserById: (id: string) => {
            calls.getUserById.push(id);
            return Promise.resolve({ data: { user: { email: "owner@example.test" } }, error: null });
          },
          generateLink: ({ email }: { email: string }) => {
            calls.generateLink.push(email);
            if (opts.linkError) return Promise.resolve({ data: null, error: { message: "boom" } });
            return Promise.resolve({ data: { properties: { hashed_token: `hashed:${email}` } }, error: null });
          },
        },
      },
    },
    anon: {
      auth: {
        verifyOtp: ({ token_hash }: { token_hash: string }) => {
          calls.verifyOtp.push(token_hash);
          return Promise.resolve({
            data: { session: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "bearer" } },
            error: null,
          });
        },
      },
    },
    log: (message: string) => logs.push(message),
    now: () => NOW,
  };
  return { deps, calls, logs };
}

const req = (query: string) => new Request(`https://mogmine.example/api/dev-login${query}`);

test("disabled by default: no DEV_LOGIN_ENABLED, 404 and no admin calls", async () => {
  const { deps, calls } = makeDeps({ ...ENV, enabled: undefined });
  const res = await handleDevLogin(req(`?key=${KEY}`), deps);
  assert.equal(res.status, 404);
  assert.deepEqual(calls.getUserById, []);
});

test("enabled must be exactly 'true'", async () => {
  for (const enabled of ["TRUE", "1", "yes", " true"]) {
    const { deps } = makeDeps({ ...ENV, enabled });
    const res = await handleDevLogin(req(`?key=${KEY}`), deps);
    assert.equal(res.status, 404, `enabled=${JSON.stringify(enabled)}`);
  }
});

test("incomplete config fails closed with 404", async () => {
  for (const env of [
    { ...ENV, key: undefined },
    { ...ENV, key: "  " },
    { ...ENV, userId: undefined },
    { ...ENV, serviceKey: undefined },
    { ...ENV, anonKey: undefined },
    { ...ENV, url: undefined },
  ]) {
    const { deps } = makeDeps(env);
    const res = await handleDevLogin(req(`?key=${KEY}`), deps);
    assert.equal(res.status, 404);
  }
  assert.equal(devLoginConfig(ENV)?.userId, OWNER);
  assert.equal(devLoginConfig({ ...ENV, enabled: "false" }), null);
});

test("wrong or missing key: 404, and the admin client is never touched", async () => {
  for (const query of ["?key=wrong-key", "", "?key=", `?key=${KEY}x`]) {
    const { deps, calls } = makeDeps(ENV);
    const res = await handleDevLogin(req(query), deps);
    assert.equal(res.status, 404, query);
    assert.deepEqual(calls.getUserById, []);
  }
});

test("key comparison is exact", () => {
  assert.equal(devLoginKeyMatches(KEY, KEY), true);
  assert.equal(devLoginKeyMatches("wrong", KEY), false);
  assert.equal(devLoginKeyMatches(null, KEY), false);
  assert.equal(devLoginKeyMatches("", KEY), false);
});

test("right key: 302 to /login with the configured owner's session in the hash", async () => {
  const { deps, calls, logs } = makeDeps(ENV);
  // Attacker-flavoured extras in the request must be ignored entirely.
  const res = await handleDevLogin(req(`?key=${KEY}&user_id=someone-else&email=evil@example.test`), deps);
  assert.equal(res.status, 302);
  const location = res.headers.get("location") ?? "";
  assert.ok(location.startsWith("https://mogmine.example/login#"), location);
  assert.ok(location.includes("access_token=access-1"), location);
  assert.ok(location.includes("refresh_token=refresh-1"), location);
  assert.deepEqual(calls.getUserById, [OWNER]);
  assert.deepEqual(calls.generateLink, ["owner@example.test"]);
  assert.deepEqual(calls.verifyOtp, ["hashed:owner@example.test"]);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes("2026-12-18T14:20:00.000Z"), logs[0]);
  assert.ok(logs[0].includes("dev login used"), logs[0]);
  assert.ok(!logs[0].includes(KEY), "the log must never contain the key");
});

test("supabase failure after a valid key: 500, no redirect, no session leaked", async () => {
  const { deps } = makeDeps(ENV, { linkError: true });
  const res = await handleDevLogin(req(`?key=${KEY}`), deps);
  assert.equal(res.status, 500);
  assert.equal(res.headers.get("location"), null);
});
