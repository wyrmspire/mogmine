import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_DRAFT, buildJournalEntry, draftFromEntry, newEntryScope } from "../journal-compose.ts";
import { linkCandidates, refHref } from "../journal-links.ts";

const acct = (id: string, environment: "trading" | "practice") => ({ id, environment, mode: environment === "practice" ? "replay" : "live", archived: false, user_id: "u" }) as never;
const accounts = [acct("live", "trading"), acct("sim", "practice")];
const prefs = (resumeId: string | null) => ({ writeAccountByWorkspace: { trading: "live", practice: "sim" }, workspaceResume: { practice: { sessionId: resumeId } } }) as never;
const pass = { id: "pass", account_id: "sim", status: "active", cursor_time: "2026-10-14T14:18:00.000Z", market_date: "2026-10-14", user_id: "u", trade_ids: [], call_ids: [] } as never;
const ctx = { userId: "u", id: "e1", now: "2026-12-01T10:00:00.000Z" };

test("scope defaults follow the workspace write target and the resumed pass", () => {
  assert.deepEqual(newEntryScope("trading", prefs(null), accounts, []), { workspace: "trading", account_id: "live", practice_session_id: null, market_at: null });
  assert.deepEqual(newEntryScope("lab", prefs(null), accounts, []), { workspace: "lab", account_id: null, practice_session_id: null, market_at: null });
  const practice = newEntryScope("practice", prefs("pass"), accounts, [pass]);
  assert.equal(practice.account_id, "sim");
  assert.equal(practice.practice_session_id, "pass");
  assert.equal(practice.market_at, "2026-10-14T14:18:00.000Z");
  assert.equal(newEntryScope("practice", prefs("missing"), accounts, [pass]).practice_session_id, null);
});

test("builds, validates and edits entries", () => {
  const scope = newEntryScope("practice", prefs("pass"), accounts, [pass]);
  const built = buildJournalEntry({ ...EMPTY_DRAFT, kind: "lesson", body: " Patience pays ", refs: [{ type: "trades", id: "t" }] }, { ...ctx, scope });
  assert.ok(built.ok);
  assert.equal(built.entry.body, "Patience pays");
  assert.equal(built.entry.practice_session_id, "pass");
  assert.equal(built.entry.recorded_at, ctx.now);
  assert.equal(buildJournalEntry({ ...EMPTY_DRAFT, body: "" }, { ...ctx, scope }).ok, false);
  const edited = buildJournalEntry({ ...draftFromEntry(built.entry), body: "Better" }, { ...ctx, now: "2026-12-02T10:00:00.000Z", scope: newEntryScope("lab", prefs(null), accounts, []), existing: built.entry });
  assert.ok(edited.ok);
  assert.equal(edited.entry.workspace, "practice");
  assert.equal(edited.entry.recorded_at, ctx.now);
  assert.equal(edited.entry.updated_at, "2026-12-02T10:00:00.000Z");
});

test("check-in carries 1-5 scales and sleep; an empty one is refused", () => {
  const scope = newEntryScope("trading", prefs(null), accounts, []);
  const ok = buildJournalEntry({ ...EMPTY_DRAFT, kind: "check_in", mood: "4", focus: "9", sleepHours: "6.5" }, { ...ctx, scope });
  assert.ok(ok.ok);
  assert.deepEqual(ok.entry.check_in, { mood: 4, sleep_hours: 6.5 });
  assert.equal(buildJournalEntry({ ...EMPTY_DRAFT, kind: "check_in" }, { ...ctx, scope }).ok, false);
});

test("link candidates are the newest per kind and refs resolve to targets", () => {
  const trades = ["a", "b", "c"].map((id, i) => ({ id, symbol: "MES", direction: "LONG", entry_time: `2026-11-0${i + 1}T10:00:00.000Z`, exit_time: null })) as never[];
  const list = linkCandidates({ trades }, 2);
  assert.deepEqual(list.map((c) => c.ref.id), ["c", "b"]);
  assert.equal(refHref({ type: "trades", id: "a" }), "/trades/a");
  assert.equal(refHref({ type: "calls", id: "x" }), null);
});
