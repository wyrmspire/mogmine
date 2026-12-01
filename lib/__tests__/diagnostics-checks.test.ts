import test from "node:test";
import assert from "node:assert";
import { runDiagnostics } from "../diagnostics/run.ts";

const OWNER = "user-123";

const validAccounts = [
  { id: "acc-real", user_id: OWNER, mode: "live", environment: "trading", lifecycle: "active" },
  { id: "acc-prac", user_id: OWNER, mode: "replay", environment: "practice", lifecycle: "active" },
];

const validTrades = [
  { id: "t-1", user_id: OWNER, account_id: "acc-real", practice_session_id: null, playbook_id: "orb-reclaim" },
  { id: "t-2", user_id: OWNER, account_id: "acc-prac", practice_session_id: "ps-1", playbook_id: "no-setup" },
];

const validPracticeSessions = [
  { id: "ps-1", user_id: OWNER, account_id: "acc-prac", market_date: "2026-12-01", trade_ids: ["t-2"], review_id: "rev-1" },
];

const validDailyReviews = [
  { id: "rev-1", user_id: OWNER, session_date: "2026-12-01", account_id: "acc-prac", practice_session_id: "ps-1" },
];

const validPlaybooks = [
  { id: "orb-reclaim", user_id: OWNER, name: "ORB" },
];

const validPrefs = {
  writeAccountByWorkspace: { trading: "acc-real", practice: "acc-prac" },
};

test("diagnostics: passing fixture", () => {
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: "v1.0.0",
    accounts: validAccounts,
    trades: validTrades,
    plans: [],
    dailyReviews: validDailyReviews,
    practiceSessions: validPracticeSessions,
    playbooks: validPlaybooks,
    prefs: validPrefs,
  });

  assert.strictEqual(snapshot.summary.fail, 0);
  assert.strictEqual(snapshot.checks.length, 8);
  for (const check of snapshot.checks) {
    assert.notStrictEqual(check.status, "fail", `Check ${check.id} failed unexpectedly: ${check.detail}`);
  }
});

test("diagnostics: failing isolation check", () => {
  // To trigger isolation failure, a trade belonging to a practice account
  // where account-view helper permits reading it in real view (e.g. if account environment is misconfigured as trading or forced).
  const badAccounts = [
    { id: "acc-prac", user_id: OWNER, mode: "live", environment: "trading" }, // account claims trading environment
  ];
  const badTrades = [
    { id: "t-1", user_id: OWNER, account_id: "acc-prac", practice_session_id: "ps-1" },
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: badAccounts,
    trades: badTrades,
    plans: [],
    dailyReviews: [],
    practiceSessions: [],
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "isolation.trading-vs-practice");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing write target environment check", () => {
  const badPrefs = {
    writeAccountByWorkspace: { trading: "acc-prac", practice: "acc-real" }, // swapped/misaligned
  };
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: validAccounts,
    trades: [],
    plans: [],
    dailyReviews: [],
    practiceSessions: [],
    playbooks: [],
    prefs: badPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "scope.write-target-environment");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing practice review uniqueness check", () => {
  const dupReviews = [
    { id: "rev-1", user_id: OWNER, session_date: "2026-12-01", account_id: "acc-prac", practice_session_id: "ps-1" },
    { id: "rev-2", user_id: OWNER, session_date: "2026-12-01", account_id: "acc-prac", practice_session_id: "ps-1" },
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: validAccounts,
    trades: [],
    plans: [],
    dailyReviews: dupReviews,
    practiceSessions: [],
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "practice.review-uniqueness");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing practice backlinks check", () => {
  const badSessions = [
    { id: "ps-1", user_id: OWNER, account_id: "acc-prac", market_date: "2026-12-01", trade_ids: ["nonexistent"], review_id: null },
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: validAccounts,
    trades: [],
    plans: [],
    dailyReviews: [],
    practiceSessions: badSessions,
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "practice.backlinks");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing practice invalid links check", () => {
  const badTrades = [
    { id: "t-1", user_id: OWNER, account_id: "acc-real", practice_session_id: "ps-1" }, // session is acc-prac
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: validAccounts,
    trades: badTrades,
    plans: [],
    dailyReviews: [],
    practiceSessions: validPracticeSessions,
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "practice.invalid-links");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing playbook orphan references check", () => {
  const badTrades = [
    { id: "t-1", user_id: OWNER, account_id: "acc-real", playbook_id: "unknown-playbook" },
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: validAccounts,
    trades: badTrades,
    plans: [],
    dailyReviews: [],
    practiceSessions: [],
    playbooks: validPlaybooks,
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "playbooks.orphan-references");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing records user-id check", () => {
  const foreignAccounts = [
    { id: "acc-foreign", user_id: "other-user", mode: "live", environment: "trading" },
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: foreignAccounts,
    trades: [],
    plans: [],
    dailyReviews: [],
    practiceSessions: [],
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "records.user-id");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});

test("diagnostics: failing accounts classification check", () => {
  const badAccounts = [
    { id: "acc-bad", user_id: OWNER, mode: "live", environment: "practice" }, // live mode with practice env
  ];
  const snapshot = runDiagnostics({
    ownerUserId: OWNER,
    now: "2026-12-01T00:00:00Z",
    build: null,
    accounts: badAccounts,
    trades: [],
    plans: [],
    dailyReviews: [],
    practiceSessions: [],
    playbooks: [],
    prefs: validPrefs,
  });

  const check = snapshot.checks.find((c) => c.id === "accounts.classification");
  assert.ok(check);
  assert.strictEqual(check?.status, "fail");
});
