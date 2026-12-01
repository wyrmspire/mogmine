// W12-F: journal_entries, goals and memories: sanitizers, persistence, backup, agent write rules, migration text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import { isTradeOrigin } from "../agent/provenance.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { sanitizeJournalEntry } from "../journal-entries.ts";
import { isGoalPeriod, sanitizeGoal } from "../goals.ts";
import { sanitizeMemoryEntry } from "../memory.ts";
import { isRecordRef } from "../record-ref.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { COLLECTION_KEYS } from "../agent/http.ts";
import { buildVocabulary } from "../agent/vocabulary.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const owner = DEFAULT_OWNER_USER_ID;
const at = "2026-12-01T15:00:00.000Z";
const entry = (extra: Record<string, unknown> = {}) => ({
  id: "j1", user_id: owner, kind: "reflection", body: "Waited for the retest.", recorded_at: at, workspace: "trading",
  refs: [], attachment_ids: [], tags: [], created_at: at, updated_at: at, ...extra,
});
const goal = (extra: Record<string, unknown> = {}) => ({
  id: "g1", user_id: owner, horizon: "month", period: "2026-12", title: "20 practice reps", status: "active",
  targets: [], links: [], created_at: at, updated_at: at, ...extra,
});
const memory = (extra: Record<string, unknown> = {}) => ({
  id: "m1", user_id: owner, kind: "lesson", title: "Wait for the retest", body: "Entries before the retest lose.", scope: {},
  status: "candidate", evidence: [], provenance: { source: "trader", at }, version: 1, tags: [], created_at: at, updated_at: at, ...extra,
});

describe("sanitizers", () => {
  it("accepts a valid journal entry and enforces its rules", () => {
    assert.equal(sanitizeJournalEntry(entry())?.market_at, null);
    assert.equal(sanitizeJournalEntry(entry({ kind: "bogus" })), null);
    assert.equal(sanitizeJournalEntry(entry({ body: "" })), null);
    assert.ok(sanitizeJournalEntry(entry({ kind: "check_in", body: "", check_in: { mood: 4, sleep_hours: 7.5 } })));
    assert.equal(sanitizeJournalEntry(entry({ kind: "check_in", body: "" })), null);
    assert.equal(sanitizeJournalEntry(entry({ check_in: { mood: 6 } })), null);
    assert.equal(sanitizeJournalEntry(entry({ check_in: { sleep_hours: 25 } })), null);
    assert.equal(sanitizeJournalEntry(entry({ recorded_at: "yesterday" })), null);
    assert.equal(sanitizeJournalEntry(entry({ market_at: "2026-10-14" })), null);
    assert.ok(sanitizeJournalEntry(entry({ market_at: "2026-10-14T14:30:00Z" })));
    assert.equal(sanitizeJournalEntry(entry({ practice_session_id: "p1" })), null, "a pass needs an account");
    assert.ok(sanitizeJournalEntry(entry({ practice_session_id: "p1", account_id: "a1" })));
    assert.equal(sanitizeJournalEntry(entry({ body: "x".repeat(20_001) })), null);
    assert.equal(sanitizeJournalEntry(entry({ title: "x".repeat(201) })), null);
    assert.equal(sanitizeJournalEntry(entry({ refs: [{ type: "nope", id: "1" }] })), null);
    assert.equal(sanitizeJournalEntry(entry({ refs: Array.from({ length: 51 }, (_, i) => ({ type: "trades", id: `t${i}` })) })), null);
    assert.equal(sanitizeJournalEntry(entry({ attachment_ids: ["not-a-uuid"] })), null);
    assert.equal(sanitizeJournalEntry(entry({ tags: Array.from({ length: 31 }, (_, i) => `t${i}`) })), null);
    assert.equal(sanitizeJournalEntry(entry({ created_by: { actor: "x" } }))?.created_by, undefined);
  });

  it("validates goal periods, targets and review", () => {
    assert.ok(sanitizeGoal(goal()));
    assert.ok(sanitizeGoal(goal({ horizon: "week", period: "2026-W49" })));
    assert.ok(isGoalPeriod("week", "2026-W53"), "2026 has 53 ISO weeks");
    assert.ok(!isGoalPeriod("week", "2025-W53"));
    assert.ok(!isGoalPeriod("week", "2026-W00"));
    assert.ok(!isGoalPeriod("month", "2026-13"));
    assert.equal(sanitizeGoal(goal({ period: "2026-W49" })), null, "month goal with a week period");
    assert.equal(sanitizeGoal(goal({ horizon: "week" })), null);
    assert.equal(sanitizeGoal(goal({ targets: [{ kind: "practice_reps", target: 0 }] })), null);
    assert.equal(sanitizeGoal(goal({ targets: [{ kind: "practice_reps", target: 1.5 }] })), null);
    assert.equal(sanitizeGoal(goal({ targets: [{ kind: "custom", target: 3 }] })), null, "custom needs a label");
    assert.ok(sanitizeGoal(goal({ targets: [{ kind: "custom", target: 3, label: "Journal daily" }] })));
    assert.equal(sanitizeGoal(goal({ targets: Array.from({ length: 11 }, () => ({ kind: "drills", target: 1 })) })), null);
    assert.equal(sanitizeGoal(goal({ parent_goal_id: "g1" })), null);
    assert.ok(sanitizeGoal(goal({ review: { saved_at: at, went_well: "a", to_improve: "b", next_focus: "c" } }))?.review);
    assert.equal(sanitizeGoal(goal({ review: { went_well: "a" } })), null);
  });

  it("validates memory entries and the confirmation fields", () => {
    assert.ok(sanitizeMemoryEntry(memory()));
    assert.equal(sanitizeMemoryEntry(memory({ version: 0 })), null);
    assert.equal(sanitizeMemoryEntry(memory({ status: "confirmed" })), null, "confirmed needs confirmed_at");
    assert.equal(sanitizeMemoryEntry(memory({ status: "confirmed", confirmed_at: at, confirmed_by: "agent" }))?.confirmed_by, "agent");
    assert.equal(sanitizeMemoryEntry(memory({ status: "confirmed", confirmed_at: at, confirmed_by: "robot" })), null);
    assert.equal(sanitizeMemoryEntry(memory({ confirmed_at: at })), null, "a candidate is not confirmed");
    assert.equal(sanitizeMemoryEntry(memory({ scope: { workspace: "moon" } })), null);
    assert.equal(sanitizeMemoryEntry(memory({ body: "x".repeat(10_001) })), null);
    assert.equal(sanitizeMemoryEntry(memory({ provenance: { source: "agent" } })), null);
    assert.equal(sanitizeMemoryEntry(memory({ supersedes_id: "m1" })), null);
    assert.ok(sanitizeMemoryEntry(memory({ review_after: "2027-01-15" })));
    assert.equal(sanitizeMemoryEntry(memory({ review_after: "soon" })), null);
    assert.ok(isRecordRef({ type: "memories", id: "m1" }));
    assert.ok(!isRecordRef({ type: "widgets", id: "m1" }));
  });
});

describe("persistence and backup", () => {
  it("round-trips through the local adapter and archives", async () => {
    const repo = createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore() }).repositories;
    const commands = createJournalCommands(repo, owner);
    assert.ok((await commands.create("journal_entries", entry())).ok);
    assert.ok((await commands.create("goals", goal())).ok);
    assert.ok((await commands.create("memories", memory())).ok);
    const bad = await commands.create("journal_entries", entry({ id: "j2", kind: "bogus" }));
    assert.ok(!bad.ok && /kind must be one of/.test(bad.error.message));
    assert.deepEqual((await commands.list("memories")).ok && (await commands.list("memories") as { value: { id: string }[] }).value.map((m) => m.id), ["m1"]);
    assert.ok((await commands.archive("goals", "g1")).ok);
    const active = await commands.list("goals", { includeArchived: false });
    assert.ok(active.ok && active.value.length === 0);
    assert.ok(!(await commands.remove("journal_entries", "j1")).ok, "archive, never delete");
  });

  it("round-trips through the Supabase adapter (fake client)", async () => {
    const repo = createSupabaseAdapter({ client: createFakeSupabase(owner), candles: createMemoryCandleStore() }).repositories;
    assert.ok((await repo.journal_entries.put(owner, sanitizeJournalEntry(entry())!)).ok);
    assert.ok((await repo.goals.put(owner, sanitizeGoal(goal())!)).ok);
    assert.ok((await repo.memories.put(owner, sanitizeMemoryEntry(memory())!)).ok);
    const listed = await repo.memories.list(owner);
    assert.ok(listed.ok && listed.value[0].id === "m1");
  });

  it("includes the three collections in backup and restore", () => {
    const e = sanitizeJournalEntry(entry())!, g = sanitizeGoal(goal())!, m = sanitizeMemoryEntry(memory())!;
    const backup = buildBackup([], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, null, null, [e], [g], [m]);
    const parsed = parseBackupFile(JSON.stringify(backup));
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.journal_entries?.map((x) => x.id), ["j1"]);
    assert.deepEqual(parsed.goals?.map((x) => x.id), ["g1"]);
    assert.deepEqual(parsed.memories?.map((x) => x.id), ["m1"]);
  });
});

describe("agent API rules", () => {
  const who = { userId: owner, tokenId: "agentkey123", scopes: ["write"] };
  const setup = () => createJournalCommands(createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore() }).repositories, owner);
  const send = (commands: ReturnType<typeof setup>, kind: "create" | "update" | "archive", type: "journal_entries" | "goals" | "memories", body: unknown, id = "", options?: { successfulOperation?: (ref: { type: string; id: string }) => Promise<boolean> }) =>
    dispatchAgentRoute(kind === "create" ? { kind, type, body } : kind === "update" ? { kind, type, id, body } : { kind, type, id }, commands, who, options);

  it("exposes the collections on the generic routes", () => {
    for (const key of ["journal_entries", "goals", "memories"]) assert.ok(COLLECTION_KEYS.includes(key as never), key);
  });

  it("stamps created_by on create and ignores a forged one; update cannot change it", async () => {
    const commands = setup();
    const forged = { actor: "agent", token_prefix: "forged", at: "2020-01-01T00:00:00.000Z" };
    for (const [type, body] of [["journal_entries", entry({ created_by: forged, user_id: undefined })], ["goals", goal({ created_by: forged, user_id: undefined })]] as const) {
      const created = await send(commands, "create", type, body);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const stored = await commands.read(type, body.id);
      const stamp = stored.ok ? (stored.value.record as { created_by?: { token_prefix: string } }).created_by : undefined;
      assert.ok(isTradeOrigin(stamp));
      assert.equal(stamp?.token_prefix, "agentkey");
      const updated = await send(commands, "update", type, { title: "Changed", created_by: null }, body.id);
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      const after = await commands.read(type, body.id);
      assert.deepEqual(after.ok ? (after.value.record as { created_by?: unknown }).created_by : null, stamp);
    }
    const listed = await send(commands, "archive", "goals", undefined, "g1");
    assert.equal(listed.status, 200);
  });

  it("memory create: server provenance, candidate or confirmed only, agent confirmation stamped", async () => {
    const commands = setup();
    const refused = await send(commands, "create", "memories", memory({ status: "rejected" }));
    assert.equal(refused.status, 422);
    const candidate = await send(commands, "create", "memories", memory({ id: "c1", provenance: { source: "trader", at }, confirmed_by: "trader", confirmed_at: at }));
    assert.equal(candidate.status, 201, JSON.stringify(candidate.body));
    const c1 = await commands.read("memories", "c1");
    assert.ok(c1.ok);
    assert.equal(c1.ok && c1.value.record.provenance.source, "agent");
    assert.equal(c1.ok && c1.value.record.provenance.token_prefix, "agentkey");
    assert.equal(c1.ok && c1.value.record.confirmed_at, null, "client confirmation ignored on a candidate");
    assert.equal(c1.ok && c1.value.record.confirmed_by, null);
    // W14 (RM-P8): a procedure with nothing behind it does not stand as verified; it is stored as a candidate.
    const direct = await send(commands, "create", "memories", memory({ id: "c2", kind: "procedure", status: "confirmed", confirmed_by: "trader" }));
    assert.equal(direct.status, 201, JSON.stringify(direct.body));
    const c2 = await commands.read("memories", "c2");
    assert.ok(c2.ok && c2.value.record.status === "candidate" && c2.value.record.confirmed_by === null);
    assert.equal(c2.ok && c2.value.record.confirmation_basis, null);
    // Backed by resolvable evidence and a recorded successful operation, the same request confirms as verified.
    await send(commands, "create", "journal_entries", entry({ id: "j1" }));
    const backed = await send(commands, "create", "memories",
      memory({ id: "c3", kind: "procedure", status: "confirmed", evidence: [{ type: "journal_entries", id: "j1" }] }),
      "", { successfulOperation: async (ref) => ref.type === "journal_entries" && ref.id === "j1" });
    assert.equal(backed.status, 201, JSON.stringify(backed.body));
    const c3 = await commands.read("memories", "c3");
    assert.ok(c3.ok && c3.value.record.status === "confirmed" && c3.value.record.confirmed_by === "agent");
    assert.ok(c3.ok && !!c3.value.record.confirmed_at && c3.value.record.confirmed_at !== at);
    assert.equal(c3.ok && c3.value.record.confirmation_basis, "verified_procedure");
  });

  it("an agent promotes a candidate, and may edit its own confirmation", async () => {
    const commands = setup();
    await send(commands, "create", "journal_entries", entry({ id: "j1" }));
    const ops = { successfulOperation: async (ref: { type: string; id: string }) => ref.type === "journal_entries" && ref.id === "j1" };
    await send(commands, "create", "memories", memory({ id: "c1", kind: "procedure", evidence: [{ type: "journal_entries", id: "j1" }] }));
    // Without the operation log wired, the promotion cannot be verified and does not stand.
    const unverified = await send(commands, "update", "memories", { status: "confirmed" }, "c1");
    assert.equal(unverified.status, 200, JSON.stringify(unverified.body));
    const still = await commands.read("memories", "c1");
    assert.equal(still.ok && still.value.record.status, "candidate");
    const promoted = await send(commands, "update", "memories", { status: "confirmed", confirmed_by: "trader", confirmed_at: at }, "c1", ops);
    assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
    const stored = await commands.read("memories", "c1");
    assert.ok(stored.ok && stored.value.record.confirmed_by === "agent" && stored.value.record.confirmed_at !== at);
    const edited = await send(commands, "update", "memories", { body: "Refined." }, "c1", ops);
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const afterEdit = await commands.read("memories", "c1");
    assert.equal(afterEdit.ok && afterEdit.value.record.status, "confirmed", "an edit re-verifies against the same backing");
    const rejected = await send(commands, "update", "memories", { status: "rejected" }, "c1");
    assert.equal(rejected.status, 422);
  });

  it("authority tiers: only procedures and evidenced observations can be agent-confirmed; the rest are stored as candidates", async () => {
    const commands = setup();
    await send(commands, "create", "journal_entries", entry({ id: "j1" }));
    const ref = [{ type: "journal_entries", id: "j1" }];
    const cases: [string, Record<string, unknown>, string, string | null][] = [
      // No operation log is wired here, so even an evidenced procedure cannot verify (W14 RM-P8); see the verification test.
      ["a1", { kind: "procedure", evidence: ref }, "candidate", null],
      ["a2", { kind: "observation", evidence: ref }, "confirmed", "deterministic"],
      ["a3", { kind: "observation" }, "candidate", null],
      ["a4", { kind: "lesson", evidence: ref }, "candidate", null],
      ["a5", { kind: "preference" }, "candidate", null],
      ["a6", { kind: "decision" }, "candidate", null],
      ["a7", { kind: "strategy" }, "candidate", null],
      ["a8", { kind: "hypothesis" }, "candidate", null],
    ];
    for (const [id, extra, status, basis] of cases) {
      const created = await send(commands, "create", "memories", memory({ id, status: "confirmed", ...extra }));
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const stored = await commands.read("memories", id);
      assert.ok(stored.ok);
      assert.equal(stored.ok && stored.value.record.status, status, id);
      assert.equal(stored.ok && (stored.value.record.confirmation_basis ?? null), basis, id);
      assert.equal(stored.ok && (stored.value.record.confirmed_by ?? null), basis ? "agent" : null, id);
    }
    await send(commands, "create", "memories", memory({ id: "p1", kind: "preference" }));
    const promote = await send(commands, "update", "memories", { status: "confirmed" }, "p1");
    assert.equal(promote.status, 200, JSON.stringify(promote.body));
    const p1 = await commands.read("memories", "p1");
    assert.equal(p1.ok && p1.value.record.status, "candidate");
    // A patch cannot forge a basis.
    await send(commands, "create", "memories", memory({ id: "p2", kind: "lesson" }));
    await send(commands, "update", "memories", { status: "confirmed", confirmation_basis: "trader" }, "p2");
    const p2 = await commands.read("memories", "p2");
    assert.ok(p2.ok && p2.value.record.status === "candidate" && !p2.value.record.confirmation_basis);
  });

  it("memory verification: a procedure needs a recorded successful operation; an observation needs resolvable evidence", async () => {
    const commands = setup();
    await send(commands, "create", "journal_entries", entry({ id: "j1" }));
    const ref = [{ type: "journal_entries", id: "j1" }];
    const yes = { successfulOperation: async () => true };
    const no = { successfulOperation: async () => false };
    const create = async (id: string, extra: Record<string, unknown>, options?: { successfulOperation?: (ref: { type: string; id: string }) => Promise<boolean> }) => {
      const created = await send(commands, "create", "memories", memory({ id, status: "confirmed", ...extra }), "", options);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const stored = await commands.read("memories", id);
      return stored.ok ? stored.value.record : null;
    };
    // Procedure + resolvable evidence + a recorded successful operation: verified.
    assert.equal((await create("v1", { kind: "procedure", evidence: ref }, yes))?.confirmation_basis, "verified_procedure");
    // Procedure + evidence, but the log holds no successful operation for it: candidate.
    assert.equal((await create("v2", { kind: "procedure", evidence: ref }, no))?.status, "candidate");
    // Procedure + a successful operation, but the evidence does not resolve: candidate.
    assert.equal((await create("v3", { kind: "procedure", evidence: [{ type: "journal_entries", id: "missing" }] }, yes))?.status, "candidate");
    // Observation stands on resolvable evidence alone; a dangling ref demotes it.
    assert.equal((await create("v5", { kind: "observation", evidence: ref }))?.confirmation_basis, "deterministic");
    assert.equal((await create("v6", { kind: "observation", evidence: [{ type: "journal_entries", id: "missing" }] }))?.status, "candidate");
    // Trader-only kinds stay trader-only even with evidence and a successful operation behind them.
    for (const [id, kind] of [["v7", "preference"], ["v8", "strategy"], ["v9", "hypothesis"], ["v10", "decision"], ["v11", "lesson"]] as const) {
      assert.equal((await create(id, { kind, evidence: ref }, yes))?.status, "candidate", kind);
    }
  });

  it("an agent cannot edit, un-confirm or archive a trader-confirmed memory", async () => {
    const commands = setup();
    assert.ok((await commands.create("memories", memory({ id: "t1", status: "confirmed", confirmed_at: at, confirmed_by: "trader" }))).ok);
    assert.ok((await commands.create("memories", memory({ id: "t2", status: "confirmed", confirmed_at: at }))).ok, "legacy confirmed reads as trader");
    for (const id of ["t1", "t2"]) {
      for (const patch of [{ body: "Changed" }, { status: "candidate" }]) {
        const result = await send(commands, "update", "memories", patch, id);
        assert.equal(result.status, 422);
        assert.match(JSON.stringify(result.body), /supersedes_id/);
      }
      assert.equal((await send(commands, "archive", "memories", undefined, id)).status, 422);
    }
    const revision = await send(commands, "create", "memories", memory({ id: "t3", supersedes_id: "t1", version: undefined }));
    assert.equal(revision.status, 201, JSON.stringify(revision.body));
    const t3 = await commands.read("memories", "t3");
    assert.equal(t3.ok && t3.value.record.version, 2);
    const missing = await send(commands, "create", "memories", memory({ id: "t4", supersedes_id: "nope" }));
    assert.equal(missing.status, 422);
  });

  it("vocabulary lists the learning-loop enums", async () => {
    const vocab = await buildVocabulary(setup());
    assert.ok(vocab.ok && vocab.value.learning_loop.memories.kinds.includes("procedure"));
  });
});

describe("migration 20261201072013_mogmine_learning_loop", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261201072013_mogmine_learning_loop.sql", import.meta.url), "utf8");
  const previous = readFileSync(new URL("../../supabase/migrations/20261130051555_mogmine_practice_and_lab_containers.sql", import.meta.url), "utf8");

  it("creates the three tables with owner RLS, grants, touch triggers and own policies", () => {
    assert.match(sql, /Applied 2026-12-01 on showmob-dev as version 20261201072013/);
    for (const name of ["journal_entries", "goals", "memories"]) {
      assert.match(sql, new RegExp(`create table public\\.mogmine_${name} \\(`));
      assert.match(sql, new RegExp(`alter table public\\.mogmine_${name} enable row level security`));
      assert.match(sql, new RegExp(`create policy mogmine_${name}_own on public\\.mogmine_${name}`));
      assert.match(sql, new RegExp(`mogmine_${name}_touch`));
      assert.match(sql, new RegExp(`grant select, insert, update, delete on table public\\.mogmine_${name} to authenticated, service_role`));
    }
    assert.equal(sql.match(/mogmine_is_allowed\(\)/g)!.length >= 6, true);
    for (const column of ["recorded_at", "kind", "horizon", "period", "status", "archived"]) assert.match(sql, new RegExp(`${column} \\w+ not null generated always`));
  });

  it("keeps every existing replace_rows table and only uses mogmine_ objects", () => {
    const list = (text: string) => /p_table not in \(([^)]*)\)/.exec(text)![1].match(/mogmine_\w+/g)!;
    const next = list(sql);
    for (const table of list(previous)) assert.ok(next.includes(table), table);
    for (const table of ["mogmine_journal_entries", "mogmine_goals", "mogmine_memories"]) assert.ok(next.includes(table), table);
    assert.ok(!/showmob_/.test(sql));
    const created = [...sql.matchAll(/create (?:table|policy|trigger|index) (?:public\.)?(\w+)/g)].map((match) => match[1]);
    for (const name of created) assert.ok(name.startsWith("mogmine_"), name);
  });
});
