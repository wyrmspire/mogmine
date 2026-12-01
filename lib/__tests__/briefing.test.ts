import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BRIEFING_CAPS, buildBriefing, currentPeriods, readBriefing } from "../agent/briefing.ts";
import { parseBriefingFilters } from "../agent/briefing-route.ts";
import { BRIEFING_PATHS } from "../agent/openapi-briefing.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { MemoryEntry } from "../memory.ts";

const NOW = Date.parse("2026-12-01T15:00:00Z");
const T = "2026-11-20T10:00:00.000Z";

function mem(id: string, over: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id, user_id: "u", kind: "lesson", title: `T ${id}`, body: "body", scope: {}, status: "confirmed", evidence: [],
    provenance: { source: "agent", at: T }, version: 1, confirmed_at: T, confirmed_by: "agent", tags: [], created_at: T, updated_at: T, ...over,
  };
}
const base = { nowMs: NOW, goals: [], journal: [], trades: [], accounts: [] };

test("periods: ISO week and month", () => {
  assert.deepEqual(currentPeriods(NOW), { month: "2026-12", week: "2026-W49" });
  assert.equal(currentPeriods(Date.parse("2026-01-01T00:00:00Z")).week, "2026-W01");
  assert.equal(currentPeriods(Date.parse("2027-01-01T00:00:00Z")).week, "2026-W53");
});

test("only confirmed memories are listed; candidates are counted with a top 5; rejected and archived are absent", () => {
  const memories = [
    mem("c1"), mem("k1", { status: "candidate", confirmed_at: null, confirmed_by: null }),
    ...Array.from({ length: 7 }, (_, i) => mem(`k${i + 2}`, { status: "candidate", confirmed_at: null, confirmed_by: null })),
    mem("r1", { status: "rejected" }), mem("s1", { status: "superseded" }), mem("a1", { archived: true }),
  ];
  const b = buildBriefing({ ...base, memories });
  assert.deepEqual(b.memories.confirmed.map((m) => m.id), ["c1"]);
  assert.equal(b.memories.candidates_to_review.count, 8);
  assert.equal(b.memories.candidates_to_review.top.length, 5);
});

test("scope filters prefer matches and drop memories scoped elsewhere", () => {
  const memories = [
    mem("global"), mem("match", { scope: { account_id: "acc1" } }), mem("other", { scope: { account_id: "acc2" } }),
    mem("ws", { scope: { workspace: "practice" } }),
  ];
  const b = buildBriefing({ ...base, memories, filters: { account_id: "acc1", workspace: "trading" } });
  assert.deepEqual(b.memories.confirmed.map((m) => m.id), ["match", "global"]);
  const none = buildBriefing({ ...base, memories });
  assert.equal(none.memories.confirmed.length, 4);
});

test("caps and size: 30 confirmed, bodies clipped, under 20 KB", () => {
  const memories = Array.from({ length: 80 }, (_, i) => mem(`m${i}`, { body: "x".repeat(9000), title: "t".repeat(190) }));
  const b = buildBriefing({ ...base, memories });
  assert.ok(b.memories.confirmed.length <= BRIEFING_CAPS.confirmed);
  assert.equal(b.memories.confirmed_total, 80);
  assert.ok(b.memories.confirmed[0].body.length <= BRIEFING_CAPS.body);
  assert.equal(b.memories.confirmed[0].body_truncated, true);
  assert.ok(JSON.stringify(b).length <= BRIEFING_CAPS.bytes);
});

test("stale: confirmed entries past review_after, date or time", () => {
  const memories = [
    mem("old", { review_after: "2026-11-30" }), mem("today", { review_after: "2026-12-01" }), mem("later", { review_after: "2026-12-05" }),
    mem("cand", { status: "candidate", confirmed_at: null, confirmed_by: null, review_after: "2026-01-01" }),
    mem("time", { review_after: "2026-12-01T14:00:00Z" }),
  ];
  assert.deepEqual(buildBriefing({ ...base, memories }).stale_memories.map((m) => m.id).sort(), ["old", "time"]);
});

test("goals: only active ones for the current month and week", () => {
  const goal = (id: string, horizon: "month" | "week", period: string, over = {}) => ({
    id, user_id: "u", horizon, period, title: id, status: "active" as const, targets: [{ kind: "drills" as const, target: 5 }], links: [],
    created_at: T, updated_at: T, ...over,
  });
  const b = buildBriefing({ ...base, memories: [], goals: [
    goal("m", "month", "2026-12"), goal("w", "week", "2026-W49"), goal("old", "week", "2026-W48"), goal("done", "month", "2026-12", { status: "done" }),
  ] });
  assert.equal(b.goals.month?.id, "m");
  assert.equal(b.goals.week?.id, "w");
  assert.equal(b.goals.month?.targets[0].target, 5);
});

test("readBriefing reads only through the bound commands; failed reads give empty sections", async () => {
  const reads: string[] = [];
  const commands = {
    list: async (key: string) => { reads.push(key); return key === "goals" ? { ok: false, error: { code: "unavailable", message: "x" } } : { ok: true, value: key === "memories" ? [mem("c1")] : [] }; },
    readSingleton: async () => ({ ok: true, value: { record: { timeZone: "America/New_York" } } }),
  } as unknown as JournalCommands;
  const b = await readBriefing(commands, NOW, { workspace: "trading" });
  assert.deepEqual(reads.sort(), ["accounts", "goals", "journal_entries", "memories", "trades"]);
  assert.equal(b.goals.month, null);
  assert.equal(b.owner.time_zone, "America/New_York");
  assert.equal(b.memories.confirmed.length, 1);
});

test("route: filters validated, owner never selectable, read scope pattern, OpenAPI entry", () => {
  assert.equal(parseBriefingFilters(new URLSearchParams("workspace=bogus")).ok, false);
  const ok = parseBriefingFilters(new URLSearchParams("workspace=lab&account_id=a1&playbook_id="));
  assert.deepEqual(ok.ok && ok.value, { workspace: "lab", account_id: "a1" });
  const handler = readFileSync(new URL("../agent/briefing-route.ts", import.meta.url), "utf8");
  assert.match(handler, /authenticateAgent\(request, deps, sharedReadLimiter\)/);
  assert.match(handler, /auth\.ctx\.userId/);
  assert.doesNotMatch(handler, /searchParams\.get\(["']owner|user_id/);
  assert.equal((BRIEFING_PATHS["/briefing"] as { get: { operationId: string } }).get.operationId, "getBriefing");
});
