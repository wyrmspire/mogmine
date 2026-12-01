import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { currentMonthId, currentWeekId, goalProgress } from "../development-progress.ts";
import { AGENT_API_VERSION } from "../agent/openapi.ts";
import { HOUSE_RULES_VERSION } from "../agent/house-rules.ts";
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
    provenance: { source: "agent", at: T }, version: 1, confirmed_at: T, confirmed_by: "trader", confirmation_basis: "trader", tags: [], created_at: T, updated_at: T, ...over,
  };
}
const base = { nowMs: NOW, goals: [], journal: [], trades: [], accounts: [] };

test("periods: ISO week and month", () => {
  assert.deepEqual(currentPeriods(NOW), { month: "2026-12", week: "2026-W49" });
  // The owner calendar is America/Chicago, not UTC: 03:00Z on Monday 7 Dec is still Sunday evening in Chicago.
  assert.equal(currentPeriods(Date.parse("2026-12-07T03:00:00Z")).week, "2026-W49");
  assert.equal(currentPeriods(Date.parse("2026-12-07T07:00:00Z")).week, "2026-W50");
  assert.equal(currentPeriods(Date.parse("2026-12-01T03:00:00Z")).month, "2026-11");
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
  assert.deepEqual(buildBriefing({ ...base, memories }).stale_memories.items.map((m) => m.id).sort(), ["old", "time"]);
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
  assert.deepEqual(reads.sort(), ["accounts", "daily_reviews", "drills", "goals", "journal_entries", "memories", "practice_sessions", "trades"]);
  assert.equal(b.goals.month, null);
  assert.equal(b.goals.status, "unavailable");
  assert.equal(b.recent_journal.status, "empty");
  assert.equal(b.memories.status, "ok");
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

const goal = (id: string, horizon: "month" | "week", period: string, targets: unknown[]) => ({
  id, user_id: "u", horizon, period, title: id, status: "active" as const, targets, links: [], created_at: T, updated_at: T,
}) as never;

test("goals: progress comes from goalProgress; briefing and Development agree on week id and counts", () => {
  const drills = [{ id: "d1", answered_at: "2026-12-01T16:00:00Z" }, { id: "d2", answered_at: "2026-11-20T16:00:00Z" }] as never[];
  const goals = [goal("w", "week", currentWeekId(NOW), [{ kind: "drills", target: 2 }, { kind: "custom", target: 1, label: "Walk" }])];
  const b = buildBriefing({ ...base, memories: [], goals, drills });
  assert.equal(b.goals.week_id, currentWeekId(NOW));
  assert.equal(b.goals.month_id, currentMonthId(NOW));
  const expected = goalProgress(goals[0] as never, { trades: [], accounts: [], reviews: [], drills, passes: [] });
  assert.deepEqual(b.goals.week?.targets.map((t) => ("count" in t ? t.count : undefined)), expected.map((p) => p.count));
  assert.equal(b.goals.week?.targets[0] && "count" in b.goals.week.targets[0] ? b.goals.week.targets[0].count : -1, 1);
  assert.equal(b.goals.status, "ok");
  assert.equal(b.goals.week?.progress_status, "ok");
});

test("failed reads are unavailable, never empty", () => {
  const b = buildBriefing({ ...base, memories: [], unavailable: ["memories", "journal_entries", "trades"] });
  assert.equal(b.memories.status, "unavailable");
  assert.equal(b.stale_memories.status, "unavailable");
  assert.equal(b.recent_journal.status, "unavailable");
  assert.equal(b.open_work.status, "unavailable");
  assert.equal(b.goals.status, "empty");
  assert.equal(buildBriefing({ ...base, memories: [] }).memories.status, "empty");
});

test("journal, candidates and open work are scoped by the query", () => {
  const entry = (id: string, workspace: string, account_id: string | null) => ({ id, kind: "reflection", workspace, account_id, recorded_at: T, title: id }) as never;
  const memories = [mem("k1", { status: "candidate", confirmed_at: null, confirmed_by: null, confirmation_basis: null, scope: { account_id: "acc2" } }), mem("k2", { status: "candidate", confirmed_at: null, confirmed_by: null, confirmation_basis: null })];
  const trade = (id: string, account_id: string) => ({ id, account_id, symbol: "NQ", entry_time: T, review_status: "new" }) as never;
  const accounts = [{ id: "acc1", mode: "live" }, { id: "acc2", mode: "live" }] as never[];
  const b = buildBriefing({
    ...base, memories, accounts, filters: { account_id: "acc1", workspace: "trading" },
    journal: [entry("j1", "trading", "acc1"), entry("j2", "practice", null), entry("j3", "trading", "acc2")],
    trades: [trade("t1", "acc1"), trade("t2", "acc2")],
  });
  assert.deepEqual(b.recent_journal.items.map((j) => j.id), ["j1"]);
  assert.deepEqual(b.memories.candidates_to_review.top.map((c) => c.id), ["k2"]);
  assert.deepEqual(b.open_work.items.map((t) => t.id), ["t1"]);
});

test("ranking: exact scope, then workspace, then global, then recency; evidence refs included", () => {
  const memories = [
    mem("new-global", { updated_at: "2026-11-25T10:00:00.000Z" }), mem("old-global", { updated_at: "2026-11-01T10:00:00.000Z" }),
    mem("ws", { scope: { workspace: "trading" }, updated_at: "2026-10-01T10:00:00.000Z" }),
    mem("acct", { scope: { workspace: "trading", account_id: "a1" }, updated_at: "2026-09-01T10:00:00.000Z", evidence: [{ type: "trades", id: "t9" }] }),
  ];
  const b = buildBriefing({ ...base, memories, filters: { workspace: "trading", account_id: "a1" } });
  assert.deepEqual(b.memories.confirmed.map((m) => m.id), ["acct", "ws", "new-global", "old-global"]);
  assert.deepEqual(b.memories.confirmed[0].evidence, [{ type: "trades", id: "t9" }]);
  assert.equal(b.memories.confirmed[0].confirmation_basis, "trader");
});

test("stale procedures are flagged by api_version; agent confirmations outside the tiers read as candidates", () => {
  const proc = (id: string, api_version: string) => mem(id, { kind: "procedure", scope: { api_version }, confirmed_by: "agent", confirmation_basis: "verified_procedure", evidence: [{ type: "trades", id: "t1" }] });
  const memories = [proc("old", "0.9.0"), proc("cur", AGENT_API_VERSION), proc("oldrules", "2026-11-01.1"), proc("currules", HOUSE_RULES_VERSION),
    mem("pref", { kind: "preference", confirmed_by: "agent", confirmation_basis: null })];
  const b = buildBriefing({ ...base, memories });
  const flagged = b.memories.confirmed.filter((m) => "stale_procedure" in m).map((m) => m.id).sort();
  assert.deepEqual(flagged, ["old", "oldrules"]);
  assert.deepEqual(b.stale_memories.items.map((m) => m.id).sort(), ["old", "oldrules"]);
  assert.ok(!b.memories.confirmed.some((m) => m.id === "pref"));
  assert.equal(b.memories.candidates_to_review.top[0].id, "pref");
});

test("full briefing stays under 20 KB with evidence and goals", () => {
  const memories = Array.from({ length: 60 }, (_, i) => mem(`m${i}`, { body: "x".repeat(2000), evidence: Array.from({ length: 50 }, (_, n) => ({ type: "trades" as const, id: `trade-${i}-${n}` })) }));
  assert.ok(JSON.stringify(buildBriefing({ ...base, memories })).length <= BRIEFING_CAPS.bytes);
});
