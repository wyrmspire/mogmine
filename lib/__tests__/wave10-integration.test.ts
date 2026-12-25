// W10 integrator wiring: practice links end to end, review uniqueness per pass, the agent create stamp, the pass
// write rule, agent-activity acknowledgement, landing routes and backups. Lane behaviour is tested in each lane's file.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { makeAccount } from "../accounts.ts";
import { unseenAgentTrades, agentActivityNotices } from "../agent-activity-notice.ts";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import { isTradeOrigin } from "../agent/provenance.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { makeDailyReview } from "../daily-review.ts";
import { reviewScopeKey, sanitizeDailyReview } from "../daily-review-sanitize.ts";
import { getDailyReviews, resetDailyReviewsForTests, restoreDailyReviews, upsertDailyReview } from "../daily-review-store.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { sanitizePlanningSession } from "../plans-sanitize.ts";
import { newPlanScope, recordingPass, withLinkedTrade } from "../practice-recording.ts";
import type { PracticeSession } from "../practice-sessions.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { DEFAULT_OWNER_USER_ID, normalizeTrade } from "../trades.ts";
import { workspaceForPath, workspaceTabSelection, WORKSPACE_HOME } from "../workspace-state.ts";
import { createFakeSupabase } from "./fake-supabase.ts";
import { computeDefaultHoldoutSplit } from "../strategy-lab/holdout.ts";
import { createResearchProject } from "../strategy-lab/projects.ts";

const owner = DEFAULT_OWNER_USER_ID;
const day = "2026-10-14";
const now = "2026-11-29T18:00:00.000Z";
const make = (id: string, mode: "eval" | "replay") => makeAccount({ id, mode, name: id, now, starting_balance_cents: 5_000_000 });
const accounts = [make("eval", "eval"), make("campaign", "replay")];
const pass = (id: string, status: PracticeSession["status"] = "active"): PracticeSession => ({
  id, account_id: "campaign", user_id: owner, title: id, market_date: day, cursor_time: `${day}T15:00:00.000Z`,
  playbook_id: null, playbook_version: null, plan_id: null, trade_ids: [], call_ids: [], review_id: null, lesson: "",
  status, started_at: now, updated_at: now, completed_at: status === "completed" ? now : null,
});
const practicePrefs = (sessionId: string | null) => sanitizePrefs({
  activeWorkspace: "practice", writeAccountByWorkspace: { trading: "eval", practice: "campaign" },
  workspaceResume: { lastWorkspace: "practice", practice: { accountId: "campaign", sessionId, marketDate: day, cursorTime: null }, lab: {} },
});
const trade = (id: string, extra: Record<string, unknown> = {}) => normalizeTrade({
  id, symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`,
  entry_price: 6000, exit_price: 6004, account_id: "campaign", ...extra,
});

describe("Practice recording", () => {
  it("records only to the resumed pass of the active Practice write account", () => {
    const sessions = [pass("pass-1"), pass("pass-2", "completed")];
    assert.equal(recordingPass("practice", practicePrefs("pass-1"), accounts, sessions)?.id, "pass-1");
    assert.equal(recordingPass("practice", practicePrefs(null), accounts, sessions), null);
    assert.equal(recordingPass("practice", practicePrefs("pass-2"), accounts, sessions), null, "a completed pass is not resumable");
    assert.equal(recordingPass("trading", practicePrefs("pass-1"), accounts, sessions), null);
    assert.deepEqual(withLinkedTrade({ ...pass("p"), trade_ids: ["a"] }, "a"), ["a"]);
    assert.deepEqual(withLinkedTrade({ ...pass("p"), trade_ids: ["a"] }, "b"), ["a", "b"]);
  });

  it("scopes new plans to the write account, plus the pass in Practice", () => {
    const sessions = [pass("pass-1")];
    const { pass: linked, ...practice } = newPlanScope("practice", practicePrefs("pass-1"), accounts, sessions);
    assert.deepEqual(practice, { account_id: "campaign", practice_session_id: "pass-1" });
    assert.equal(linked?.id, "pass-1");
    const { pass: none, ...trading } = newPlanScope("trading", practicePrefs("pass-1"), accounts, sessions);
    assert.deepEqual(trading, { account_id: "eval" });
    assert.equal(none, null);
  });

  it("keeps the pass link on trades and plans, and drops it without an account", () => {
    assert.equal(trade("t", { practice_session_id: "pass-1" }).practice_session_id, "pass-1");
    assert.equal(trade("t", { practice_session_id: "pass-1", account_id: null }).practice_session_id, undefined);
    const plan = sanitizePlanningSession({ id: "p", session_date: day, name: "Plan", account_id: "campaign", practice_session_id: "pass-1" });
    assert.equal(plan?.account_id, "campaign");
    assert.equal(plan?.practice_session_id, "pass-1");
    assert.equal(sanitizePlanningSession({ id: "p", session_date: day, name: "Plan", practice_session_id: "pass-1" })?.practice_session_id, undefined);
  });
});

describe("Daily reviews are unique per (date, account, pass)", () => {
  beforeEach(() => resetDailyReviewsForTests());
  const review = (passId: string, lesson: string) => makeDailyReview({
    session_date: day, account_id: "campaign", practice_session_id: passId, recorded_at: now, lesson,
  });

  it("two passes on the same date and account keep separate reviews through upsert and restore", () => {
    upsertDailyReview(review("pass-1", "first"));
    upsertDailyReview(review("pass-2", "second"));
    upsertDailyReview(makeDailyReview({ session_date: day, account_id: "campaign", recorded_at: now, lesson: "legacy" }));
    assert.equal(getDailyReviews().length, 3);
    restoreDailyReviews([review("pass-1", "restored")]);
    const lessons = getDailyReviews().map((item) => item.lesson).sort();
    assert.deepEqual(lessons, ["legacy", "restored", "second"]);
    assert.equal(sanitizeDailyReview(review("pass-1", "x"))?.practice_session_id, "pass-1");
    assert.notEqual(reviewScopeKey(review("pass-1", "")), reviewScopeKey(review("pass-2", "")));
  });
});

describe("Agent create stamp and pass write rule", () => {
  const setup = async () => {
    const db = createFakeSupabase(owner);
    const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
    for (const account of accounts) assert.ok((await repo.accounts.put(owner, account)).ok);
    return createJournalCommands(repo, owner);
  };
  const who = { userId: owner, tokenId: "agentkey123", scopes: ["write"] };
  const body = (id: string, extra: Record<string, unknown> = {}) => ({
    id, symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`,
    entry_price: 6000, exit_price: 6004, account_id: "campaign", ...extra,
  });

  it("stamps created_by on an agent create; an update can neither change nor clear it", async () => {
    const commands = await setup();
    const forged = { actor: "agent", token_prefix: "forged", at: "2020-01-01T00:00:00.000Z" };
    const created = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("a", { created_by: forged }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const stored = await commands.read("trades", "a");
    assert.ok(stored.ok && isTradeOrigin(stored.value.record.created_by));
    const stamp = stored.ok ? stored.value.record.created_by : undefined;
    assert.equal(stamp?.token_prefix, "agentkey");
    const updated = await dispatchAgentRoute({ kind: "update", type: "trades", id: "a", body: { note: "Waited", created_by: null } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    const after = await commands.read("trades", "a");
    assert.deepEqual(after.ok ? after.value.record.created_by : null, stamp);
  });

  it("refuses a pass link on a Trading account or without an account", async () => {
    const commands = await setup();
    assert.ok((await commands.create("practice_sessions", pass("pass-1"))).ok);
    const trading = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("b", { account_id: "eval", practice_session_id: "pass-1" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(trading.status, 422, JSON.stringify(trading.body));
    const unassigned = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("c", { account_id: null, practice_session_id: "pass-1" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(unassigned.status, 422, JSON.stringify(unassigned.body));
    const practice = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("d", { practice_session_id: "pass-1" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(practice.status, 201, JSON.stringify(practice.body));
  });
});

describe("Agent activity acknowledgement", () => {
  it("announces agent-created trades after the seen instant, never edited ones or samples", () => {
    const stamp = (at: string) => ({ actor: "agent" as const, token_prefix: "agent", at });
    const rows = [
      { id: "old", account_id: "eval", created_by: stamp("2026-11-29T10:00:00Z") },
      { id: "new", account_id: "eval", created_by: stamp("2026-11-29T12:00:00Z") },
      { id: "edited", account_id: "eval" },
      { id: "sample", account_id: "eval", is_sample: true, created_by: stamp("2026-11-29T12:00:00Z") },
    ];
    const unseen = unseenAgentTrades(rows, "2026-11-29T11:00:00Z");
    assert.deepEqual(unseen.map((row) => row.id), ["new", "sample"]);
    const notices = agentActivityNotices(unseen, accounts, new Set());
    assert.deepEqual(notices.map((notice) => [notice.accountId, notice.tradeIds]), [["eval", ["new"]]]);
    assert.deepEqual(unseenAgentTrades(rows, null).map((row) => row.id), ["old", "new", "sample"]);
    assert.equal(sanitizePrefs({ agentActivitySeenAt: "nope" }).agentActivitySeenAt, null);
  });
});

describe("Landing routes", () => {
  it("maps each workspace home to its route, and shared screens to none", () => {
    assert.deepEqual(WORKSPACE_HOME, { trading: "/", practice: "/practice", lab: "/strategy-lab" });
    assert.equal(workspaceForPath("/"), "trading");
    assert.equal(workspaceForPath("/practice"), "practice");
    assert.equal(workspaceForPath("/strategy-lab"), "lab");
    assert.equal(workspaceForPath("/feed"), null);
    assert.equal(workspaceForPath("/review/day/2026-10-14"), null);
  });

  it("shows no workspace tab selected on Experiences, its own room (docs/45)", () => {
    assert.equal(workspaceTabSelection("/experiences", "trading"), null);
    assert.equal(workspaceTabSelection("/experiences", "practice"), null);
    assert.equal(workspaceTabSelection("/experiences/teach", "lab"), null);
    // Shared screens that follow the active workspace keep its tab.
    assert.equal(workspaceTabSelection("/feed", "practice"), "practice");
    assert.equal(workspaceTabSelection("/review", "lab"), "lab");
    assert.equal(workspaceTabSelection("/", "trading"), "trading");
  });
});

describe("Backups carry Practice sessions", () => {
  it("round-trips sessions and keeps pass links on trades", () => {
    const backup = buildBackup([trade("t", { practice_session_id: "pass-1" })], undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [pass("pass-1")]);
    const parsed = parseBackupFile(JSON.stringify(backup));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.ok && parsed.practice_sessions?.map((session) => session.id), ["pass-1"]);
    assert.equal(parsed.ok && parsed.trades[0].practice_session_id, "pass-1");
  });

  it("round-trips Strategy Lab research projects", () => {
    const project = createResearchProject({ name: "Morning study", playbook_id: null, playbook_version: null, r_size_cents: 30_000,
      r_basis_account_id: null, hypothesis: null }, "study", owner, now, computeDefaultHoldoutSplit(["2026-11-23", "2026-11-24"]));
    assert.ok(project);
    const backup = buildBackup([trade("t")], undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, null, [project]);
    const parsed = parseBackupFile(JSON.stringify(backup));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.ok && parsed.lab_projects?.map((item) => item.id), ["study"]);
  });
});

describe("Account classification at the API boundary", () => {
  const base = { id: "x", name: "X", starting_balance_cents: 5_000_000 };
  const setup = async () => {
    const db = createFakeSupabase(owner);
    const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
    return createJournalCommands(repo, owner);
  };

  it("refuses unknown values and contradictions instead of reinterpreting them", async () => {
    const commands = await setup();
    const refused = [
      { environment: "lab" }, { purpose: "casino" }, { lifecycle: "done" }, { simulated_rules_kind: "prop" },
      { target_reps: 0 }, { target_reps: 2.5 }, { playbook_ids: [1] },
      { environment: "trading", mode: "replay" }, { environment: "practice", mode: "eval" },
      { environment: "trading", purpose: "practice" }, { environment: "practice", purpose: "eval" },
      { environment: "trading", simulated_rules_kind: "eval" },
    ];
    for (const extra of refused) {
      const result = await commands.create("accounts", { ...base, id: `x-${JSON.stringify(extra)}`, ...extra });
      assert.equal(result.ok, false, JSON.stringify(extra));
    }
    const ok = await commands.create("accounts", { ...base, environment: "practice", purpose: "practice", simulated_rules_kind: "eval", target_reps: 100 });
    assert.ok(ok.ok, JSON.stringify(ok));
  });

  it("keeps an account's environment fixed after creation", async () => {
    const commands = await setup();
    assert.ok((await commands.create("accounts", { ...base, mode: "eval" })).ok);
    const moved = await commands.update("accounts", "x", { mode: "replay" });
    assert.equal(moved.ok, false);
    const renamed = await commands.update("accounts", "x", { name: "Eval 50K" });
    assert.ok(renamed.ok, JSON.stringify(renamed));
  });
});

describe("HR-14: agent practice trades link to their pass", () => {
  const who = { userId: owner, tokenId: "agentkey123", scopes: ["write"] };
  const body = (id: string, extra: Record<string, unknown> = {}) => ({
    id, symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`,
    entry_price: 6000, exit_price: 6004, account_id: "campaign", ...extra,
  });
  const setup = async (passes: PracticeSession[]) => {
    const db = createFakeSupabase(owner);
    const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
    for (const account of accounts) assert.ok((await repo.accounts.put(owner, account)).ok);
    for (const session of passes) assert.ok((await repo.practice_sessions.put(owner, session)).ok);
    return createJournalCommands(repo, owner);
  };
  const codes = (result: { body: unknown }) => ((result.body as { warnings?: { code: string }[] }).warnings ?? []).map((w) => w.code);

  it("links the one open pass for the account and date, and says so", async () => {
    const commands = await setup([pass("pass-1"), { ...pass("old"), market_date: "2026-10-13", cursor_time: "2026-10-13T15:00:00.000Z" }]);
    const saved = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("a") }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.ok(codes(saved).includes("practice_session_linked"));
    const stored = await commands.read("trades", "a");
    assert.equal(stored.ok && stored.value.record.practice_session_id, "pass-1");
  });

  it("saves unlinked with a warning when several passes match, and leaves Trading trades alone", async () => {
    const commands = await setup([pass("pass-1"), pass("pass-2")]);
    const saved = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("b") }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.ok(codes(saved).includes("practice_session_unlinked"));
    const stored = await commands.read("trades", "b");
    assert.equal(stored.ok && stored.value.record.practice_session_id, undefined);
    const trading = await dispatchAgentRoute({ kind: "create", type: "trades", body: body("c", { account_id: "eval" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(trading.status, 201);
    assert.ok(!codes(trading).some((code) => code.startsWith("practice_session")));
  });
});
