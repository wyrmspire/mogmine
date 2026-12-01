// W13-D: week_reviews sanitizer, registration, backup, agent write path, save without a goal, migration text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import { COLLECTION_KEYS } from "../agent/http.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { sanitizeGoal } from "../goals.ts";
import { RECORD_CONTRACTS } from "../persistence/registry.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";
import { buildWeekReview, initialWeekTexts, parseWeekReview, reviewForWeek, sanitizeWeekReview, weekReviewId } from "../week-reviews.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const owner = DEFAULT_OWNER_USER_ID;
const at = "2026-12-01T15:00:00.000Z";
const review = (extra: Record<string, unknown> = {}) => ({
  id: weekReviewId("2026-W49"), user_id: owner, week: "2026-W49", went_well: "Waited", to_improve: "Size", next_focus: "Retests",
  notes: "", goal_id: null, refs: [], created_at: at, updated_at: at, ...extra,
});
const texts = { went_well: " a ", to_improve: "b", next_focus: "c", notes: "n" };

describe("week review sanitizer", () => {
  it("accepts a valid review and enforces the derived id", () => {
    assert.ok(sanitizeWeekReview(review()));
    assert.ok(sanitizeWeekReview(review({ goal_id: "g1", refs: [{ type: "trades", id: "t1" }] })));
    const wrongId = parseWeekReview(review({ id: "other" }));
    assert.ok(!wrongId.ok && /one review per week/.test(wrongId.message));
    assert.equal(sanitizeWeekReview(review({ week: "2026-W54", id: weekReviewId("2026-W54") })), null);
    assert.equal(sanitizeWeekReview(review({ went_well: "x".repeat(5001) })), null);
    assert.equal(sanitizeWeekReview(review({ notes: "x".repeat(20_001) })), null);
    assert.equal(sanitizeWeekReview(review({ refs: [{ type: "nope", id: "1" }] })), null);
    assert.equal(sanitizeWeekReview(review({ updated_at: "2026-11-01T00:00:00.000Z" })), null);
    assert.equal(sanitizeWeekReview({ ...review(), user_id: undefined }), null);
  });
});

describe("save without a week goal", () => {
  it("builds, persists and replaces the review of a week with no goal", async () => {
    const first = buildWeekReview("2026-W49", texts, undefined, undefined, owner, at);
    assert.equal(first.goal_id, null);
    assert.equal(first.went_well, "a");
    const commands = createJournalCommands(createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore() }).repositories, owner);
    assert.ok((await commands.create("week_reviews", first)).ok);
    const later = buildWeekReview("2026-W49", { ...texts, notes: "more" }, first, undefined, owner, "2026-12-02T10:00:00.000Z");
    assert.equal(later.id, first.id);
    assert.equal(later.created_at, first.created_at);
    assert.ok((await commands.update("week_reviews", later.id, { ...later })).ok);
    const listed = await commands.list("week_reviews");
    assert.ok(listed.ok && listed.value.length === 1 && listed.value[0].notes === "more");
    assert.equal(reviewForWeek(listed.ok ? listed.value : [], "2026-W49")?.notes, "more");
  });

  it("shows a legacy goal review until a record exists", () => {
    const goal = sanitizeGoal({ id: "g1", user_id: owner, horizon: "week", period: "2026-W49", title: "Retests", status: "active", targets: [], links: [],
      review: { saved_at: at, went_well: "old good", to_improve: "old bad", next_focus: "old next" }, created_at: at, updated_at: at })!;
    assert.equal(initialWeekTexts(undefined, goal).went_well, "old good");
    const saved = buildWeekReview("2026-W49", texts, undefined, goal, owner, at);
    assert.equal(saved.goal_id, "g1");
    assert.equal(initialWeekTexts(saved, goal).went_well, "a");
    assert.equal(initialWeekTexts(undefined, undefined).notes, "");
  });
});

describe("registration", () => {
  it("is a registered, synced, backed-up collection", async () => {
    assert.ok(COLLECTION_KEYS.includes("week_reviews"));
    const entry = RECORD_CONTRACTS.find((item) => item.key === "week_reviews");
    assert.equal(entry?.table, "mogmine_week_reviews");
    assert.equal(entry?.inBackup, true);
    const repo = createSupabaseAdapter({ client: createFakeSupabase(owner), candles: createMemoryCandleStore() }).repositories;
    assert.ok((await repo.week_reviews.put(owner, sanitizeWeekReview(review())!)).ok);
    const listed = await repo.week_reviews.list(owner);
    assert.ok(listed.ok && listed.value[0].week === "2026-W49");
  });

  it("round-trips through backup", () => {
    const r = sanitizeWeekReview(review())!;
    const backup = buildBackup([], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, null, null, null, null, null, [r]);
    const parsed = parseBackupFile(JSON.stringify(backup));
    assert.ok(parsed.ok);
    if (parsed.ok) assert.deepEqual(parsed.week_reviews?.map((x) => x.id), [weekReviewId("2026-W49")]);
  });

  it("agents can write a review; the server stamps owner and origin", async () => {
    const commands = createJournalCommands(createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore() }).repositories, owner);
    const who = { userId: owner, tokenId: "agentkey123", scopes: ["write"] };
    const forged = { actor: "x" };
    const created = await dispatchAgentRoute({ kind: "create", type: "week_reviews", body: review({ user_id: undefined, created_by: forged }) }, commands, who);
    assert.equal(created.status, 201);
    const stored = await commands.read("week_reviews", weekReviewId("2026-W49"));
    assert.ok(stored.ok && stored.value.record.user_id === owner && stored.value.record.created_by?.actor === "agent");
    const wrongId = await dispatchAgentRoute({ kind: "create", type: "week_reviews", body: review({ id: "mine" }) }, commands, who);
    assert.equal(wrongId.status, 422);
  });
});

describe("migration 20261202000000_mogmine_w13_week_reviews_attachments.sql (week_reviews part)", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261202000000_mogmine_w13_week_reviews_attachments.sql", import.meta.url), "utf8");
  const previous = readFileSync(new URL("../../supabase/migrations/20261201072013_mogmine_learning_loop.sql", import.meta.url), "utf8");
  it("has the W12 table shape and extends the allowlist by exactly week_reviews", () => {
    assert.match(sql, /create table public\.mogmine_week_reviews \(/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /create policy mogmine_week_reviews_own/);
    assert.match(sql, /mogmine_week_reviews_touch/);
    assert.match(sql, /create unique index mogmine_week_reviews_week_idx/);
    const list = (text: string) => /p_table not in \(([^)]*)\)/.exec(text)![1].match(/mogmine_\w+/g)!;
    assert.deepEqual(list(sql), [...list(previous), "mogmine_week_reviews"]);
    assert.ok(!/showmob_/.test(sql));
  });
});
