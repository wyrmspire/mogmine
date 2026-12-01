// HR-14 integrity follow-up: the daily-review unique index gains the practice pass, an explicit
// practice_session_id is validated against the pass it names, and the pass's trade_ids / review_id
// stay in sync on both the agent API and the pure summary helpers the Practice page reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { makeAccount } from "../accounts.ts";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { computePassSummary, unlinkedPracticeTrades, recoverPracticeSessionBacklinks, type PracticeSession } from "../practice-sessions.ts";
import { DEFAULT_OWNER_USER_ID, normalizeTrade } from "../trades.ts";
import { DailyReviewInputSchema } from "../agent/openapi-schemas.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const owner = DEFAULT_OWNER_USER_ID;
const day = "2026-10-14";
const otherDay = "2026-10-13";
const now = "2026-11-30T12:00:00.000Z";
const who = { userId: owner, tokenId: "agentkey123", scopes: ["write"] };

const make = (id: string, mode: "eval" | "replay") => makeAccount({ id, mode, name: id, now, starting_balance_cents: 5_000_000 });
const accounts = [make("eval", "eval"), make("campaign", "replay"), make("campaign-2", "replay")];
const pass = (id: string, extra: Partial<PracticeSession> = {}): PracticeSession => ({
  id, account_id: "campaign", user_id: owner, title: id, market_date: day, cursor_time: `${day}T15:00:00.000Z`,
  playbook_id: null, playbook_version: null, plan_id: null, trade_ids: [], call_ids: [], review_id: null, lesson: "",
  status: "active", started_at: now, updated_at: now, completed_at: null, ...extra,
});
const donePass = pass("pass-done", { status: "completed", completed_at: now });
const otherDayPass = pass("pass-old", { market_date: otherDay, cursor_time: `${otherDay}T15:00:00.000Z` });
const otherAccountPass = pass("pass-other", { account_id: "campaign-2" });

const setup = async (passes: PracticeSession[]) => {
  const db = createFakeSupabase(owner);
  const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
  for (const account of accounts) assert.ok((await repo.accounts.put(owner, account)).ok);
  for (const session of passes) assert.ok((await repo.practice_sessions.put(owner, session)).ok);
  return createJournalCommands(repo, owner);
};
const tradeBody = (id: string, extra: Record<string, unknown> = {}) => ({
  id, symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`,
  entry_price: 6000, exit_price: 6004, account_id: "campaign", ...extra,
});
const reviewBody = (id: string, extra: Record<string, unknown> = {}) => ({
  id, session_date: day, account_id: "campaign", recorded_at: now,
  points: [], trade_ids: [], plan_ids: [], lesson: "", status: "draft", ...extra,
});
const sessionRecord = async (commands: Awaited<ReturnType<typeof setup>>, id: string) => {
  const stored = await commands.read("practice_sessions", id);
  assert.ok(stored.ok, id);
  return stored.value.record;
};
const message = (result: { body: unknown }) => JSON.stringify(result.body);

describe("migration: daily review uniqueness includes the pass", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261130131500_mogmine_daily_reviews_practice_scope.sql", import.meta.url), "utf8");

  it("rebuilds the scope index with the pass id and touches nothing but that mogmine_ index", () => {
    assert.match(sql, /MIGRATION NEEDS APPLYING \(apply_migration via Supabase MCP\)\. Written by a worker; never applied by a worker\./);
    assert.match(sql, /drop index public\.mogmine_daily_reviews_scope_idx;/);
    assert.match(sql, /create unique index mogmine_daily_reviews_scope_idx on public\.mogmine_daily_reviews \(user_id, session_date, coalesce\(account_id, ''\), coalesce\(record->>'practice_session_id', ''\)\);/);
    assert.doesNotMatch(sql, /showmob_/i);
    assert.doesNotMatch(sql, /site_url|disable_signup/i);
  });
});

describe("explicit practice_session_id is validated on trade writes", () => {
  it("refuses a pass that does not exist, belongs to another account, or is for another date", async () => {
    const commands = await setup([pass("pass-1"), otherDayPass, otherAccountPass]);
    const missing = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a", { practice_session_id: "nope" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(missing.status, 422, message(missing));
    assert.match(message(missing), /does not name a Practice session/);
    const wrongAccount = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("b", { practice_session_id: "pass-other" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(wrongAccount.status, 422, message(wrongAccount));
    assert.match(message(wrongAccount), /belongs to account campaign-2/);
    const wrongDate = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("c", { practice_session_id: "pass-old" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(wrongDate.status, 422, message(wrongDate));
    assert.match(message(wrongDate), /is for 2026-10-13, not 2026-10-14/);
  });

  it("refuses a completed pass on create and on update, and a date move away from the linked pass", async () => {
    const commands = await setup([pass("pass-1"), donePass]);
    const created = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a", { practice_session_id: "pass-done" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(created.status, 422, message(created));
    assert.match(message(created), /is completed/);
    const ok = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("b", { practice_session_id: "pass-1" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(ok.status, 201, message(ok));
    const moved = await dispatchAgentRoute({ kind: "update", type: "trades", id: "b", body: { practice_session_id: "pass-done" } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(moved.status, 422, message(moved));
    const redated = await dispatchAgentRoute({ kind: "update", type: "trades", id: "b", body: { entry_time: `${otherDay}T15:00:00Z`, exit_time: `${otherDay}T15:05:00Z` } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(redated.status, 422, message(redated));
    assert.match(message(redated), /is for 2026-10-14, not 2026-10-13/);
  });

  it("the ambiguous-match warning no longer tells the agent to create a session", async () => {
    const commands = await setup([pass("pass-1"), pass("pass-2")]);
    const saved = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a") }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(saved.status, 201, message(saved));
    const warnings = (saved.body as { warnings?: { code: string; message: string }[] }).warnings ?? [];
    const unlinked = warnings.find((warning) => warning.code === "practice_session_unlinked");
    assert.ok(unlinked, message(saved));
    assert.doesNotMatch(unlinked.message, /create a session/);
  });
});

describe("explicit practice_session_id is validated on review writes", () => {
  it("refuses mismatched passes, accepts a completed pass, and keeps two passes' reviews apart", async () => {
    const commands = await setup([pass("pass-1"), pass("pass-2"), donePass, otherDayPass, otherAccountPass]);
    const wrongAccount = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r1", { practice_session_id: "pass-other" }) }, commands, who);
    assert.equal(wrongAccount.status, 422, message(wrongAccount));
    const wrongDate = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r2", { practice_session_id: "pass-old" }) }, commands, who);
    assert.equal(wrongDate.status, 422, message(wrongDate));
    const first = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r3", { practice_session_id: "pass-1" }) }, commands, who);
    assert.equal(first.status, 201, message(first));
    const second = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r4", { practice_session_id: "pass-2" }) }, commands, who);
    assert.equal(second.status, 201, message(second));
    const completed = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r5", { practice_session_id: "pass-done" }) }, commands, who);
    assert.equal(completed.status, 201, message(completed));
  });
});

describe("the pass's link lists stay in sync on API writes", () => {
  it("gains a trade on explicit and on auto link, moves it on update, drops it on clear and on remove", async () => {
    const commands = await setup([pass("pass-1"), pass("pass-2")]);
    const explicit = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a", { practice_session_id: "pass-1" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(explicit.status, 201, message(explicit));
    assert.deepEqual((await sessionRecord(commands, "pass-1")).trade_ids, ["a"]);

    const moved = await dispatchAgentRoute({ kind: "update", type: "trades", id: "a", body: { practice_session_id: "pass-2" } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(moved.status, 200, message(moved));
    assert.deepEqual((await sessionRecord(commands, "pass-1")).trade_ids, []);
    assert.deepEqual((await sessionRecord(commands, "pass-2")).trade_ids, ["a"]);

    const cleared = await dispatchAgentRoute({ kind: "update", type: "trades", id: "a", body: { practice_session_id: null } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(cleared.status, 200, message(cleared));
    assert.deepEqual((await sessionRecord(commands, "pass-2")).trade_ids, []);

    const relinked = await dispatchAgentRoute({ kind: "update", type: "trades", id: "a", body: { practice_session_id: "pass-1" } }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(relinked.status, 200, message(relinked));
    const removed = await dispatchAgentRoute({ kind: "remove", type: "trades", id: "a" }, commands, who);
    assert.equal(removed.status, 200, message(removed));
    assert.deepEqual((await sessionRecord(commands, "pass-1")).trade_ids, []);
  });

  it("gains the auto-linked trade and the saved review, and drops the review on remove", async () => {
    const commands = await setup([pass("pass-1"), otherDayPass, donePass]);
    const auto = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a") }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(auto.status, 201, message(auto));
    assert.deepEqual((await sessionRecord(commands, "pass-1")).trade_ids, ["a"]);

    const review = await dispatchAgentRoute({ kind: "create", type: "daily_reviews", body: reviewBody("r1", { practice_session_id: "pass-1" }) }, commands, who);
    assert.equal(review.status, 201, message(review));
    assert.equal((await sessionRecord(commands, "pass-1")).review_id, "r1");
    const removed = await dispatchAgentRoute({ kind: "remove", type: "daily_reviews", id: "r1" }, commands, who);
    assert.equal(removed.status, 200, message(removed));
    assert.equal((await sessionRecord(commands, "pass-1")).review_id, null);
  });
});

describe("pass summaries for the Practice page", () => {
  const account = makeAccount({ id: "campaign", mode: "replay", name: "campaign", now, starting_balance_cents: 5_000_000, r_size_cents: 2500 });
  const trade = (id: string, extra: Record<string, unknown> = {}) => normalizeTrade({
    id, symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`,
    entry_price: 6000, exit_price: 6004, account_id: "campaign", ...extra,
  });
  const first = { ...pass("pass-1"), account_id: "campaign", trade_ids: ["t2"] };
  const second = pass("pass-2");
  const trades = [
    trade("t1", { practice_session_id: "pass-1", exit_price: 6010 }),
    trade("t2", { exit_price: 5995 }),
    trade("t3", { practice_session_id: "pass-2", exit_price: 6005 }),
    trade("t4"),
    trade("t5", { is_sample: true }),
  ];

  it("counts reps and R per pass, by link field or by trade_ids", () => {
    assert.deepEqual(computePassSummary(first, account, trades), { reps: 2, resultR: 1 });
    assert.deepEqual(computePassSummary(second, account, trades), { reps: 1, resultR: 1 });
  });

  it("lists only the account's unclaimed, non-sample practice trades as unlinked", () => {
    assert.deepEqual(unlinkedPracticeTrades(account, [first, second], trades).map((item) => item.id), ["t4"]);
  });
});

describe("authoritative backlinks, archived passes, trade edits, and OpenAPI schema", () => {
  it("recovers session backlinks cleanly via recoverPracticeSessionBacklinks", () => {
    const s = pass("pass-1");
    const trs = [normalizeTrade({ id: "t1", symbol: "MES", direction: "LONG", quantity: 1, entry_time: `${day}T15:00:00Z`, exit_time: `${day}T15:05:00Z`, entry_price: 6000, exit_price: 6004, account_id: "campaign", practice_session_id: "pass-1" })];
    const revs = [{ id: "r1", practice_session_id: "pass-1" }];
    const recovered = recoverPracticeSessionBacklinks(s, trs, revs);
    assert.deepEqual(recovered, { trade_ids: ["t1"], review_id: "r1" });
  });

  it("blocks new trade execution on an archived pass", async () => {
    const archivedPass = pass("pass-archived", { status: "archived" });
    const commands = await setup([archivedPass]);
    const res = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("a", { practice_session_id: "pass-archived" }) }, commands, who, { nowMs: Date.parse(now) });
    assert.equal(res.status, 422);
  });

  it("allows annotation or note update on an existing trade already linked to a completed pass", async () => {
    const commands = await setup([donePass]);
    // Create trade first while pass was active or by bypassing check if needed, or create trade then complete pass
    const created = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("t-existing", { practice_session_id: "pass-done" }) }, commands, who, { nowMs: Date.parse(now) });
    // Wait, create trade on completed pass should be blocked. Let's create on pass-1 then complete pass-1.
    const commands2 = await setup([pass("pass-1")]);
    const ok = await dispatchAgentRoute({ kind: "create", type: "trades", body: tradeBody("t-existing", { practice_session_id: "pass-1" }) }, commands2, who, { nowMs: Date.parse(now) });
    assert.equal(ok.status, 201);
    // Now complete pass-1
    await commands2.update("practice_sessions", "pass-1", { status: "completed", completed_at: now });
    // Now update existing trade annotation (e.g. note or post_exit_notes)
    const updated = await dispatchAgentRoute({ kind: "update", type: "trades", id: "t-existing", body: { note: "Good management review" } }, commands2, who, { nowMs: Date.parse(now) });
    assert.equal(updated.status, 200, message(updated));
  });

  it("documents uniqueness and review guidance in DailyReviewInputSchema description", () => {
    assert.ok(DailyReviewInputSchema.description);
    assert.match(DailyReviewInputSchema.description as string, /session_date/);
  });
});
