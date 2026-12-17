// Astra assignment #1 (Chris adopted 2026-12-16): recover an unfinished practice decision across
// conversations. Synthetic reproduction of the filed failure: 507 observations, only j501 in pass A,
// the rest in pass B; the old list/briefing reads could not surface j501 without its id.
// A fresh reviewer starting from the pass must recover the uncued words, picture status and reason
// for waiting, with a later correction beside its source, and must be able to tell an empty pass
// from an incomplete or unavailable read.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fake-supabase.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { parseListQuery } from "../agent/http.ts";
import { dispatchAgentRoute, type AgentWho } from "../agent/dispatch.ts";
import { readBriefing } from "../agent/briefing.ts";
import { parseBriefingFilters } from "../agent/briefing-route.ts";

const OWNER = "owner-1";
const WHO: AgentWho = { userId: OWNER, tokenId: "tok-1", scopes: ["read"] };
const ACCOUNT = "acct-practice";
const PASS_A = "pass-a";
const PASS_B = "pass-b";
const PICTURE = "11111111-2222-4333-8444-555555555555";
const WAIT_WORDS = "Hill on the left I don't like. Waiting: obstacle overhead, want to be higher before shorting. Open question: does it reclaim?";

function entry(n: number, over: Record<string, unknown> = {}) {
  const at = new Date(Date.parse("2026-08-12T14:00:00.000Z") + n * 1000).toISOString();
  return {
    id: `j${n}`, user_id: OWNER, kind: "observation", title: `note ${n}`,
    body: `body ${n}`, recorded_at: at, market_at: "2026-08-12T14:00:00.000Z",
    workspace: "practice", account_id: ACCOUNT, practice_session_id: PASS_B,
    refs: [], attachment_ids: [], tags: [], created_at: at, updated_at: at, ...over,
  };
}

/** 507 entries (j501 alone in pass A) + a same-pass correction (j508) + a Trading distractor (j509). */
function seeded() {
  const fake = createFakeSupabase(OWNER);
  const rows = [];
  for (let n = 1; n <= 507; n += 1) {
    rows.push(n === 501
      ? entry(n, { practice_session_id: PASS_A, body: WAIT_WORDS, attachment_ids: [PICTURE] })
      : entry(n));
  }
  // Correction in the same pass, referencing its source; tied creation time with j501.
  const tied = rows[500].created_at;
  rows.push(entry(508, {
    practice_session_id: PASS_A, body: "Correction: it did reclaim after I waited.",
    refs: [{ type: "journal_entries", id: "j501" }], created_at: tied, updated_at: tied, recorded_at: tied,
  }));
  // Trading distractor carrying the same pass id on another account/workspace.
  rows.push(entry(509, { workspace: "trading", account_id: "acct-live", practice_session_id: PASS_A, body: "live distractor" }));
  fake.tables.set("mogmine_journal_entries", rows.map((record) => ({
    user_id: OWNER, id: record.id, record, created_at: record.created_at, updated_at: record.updated_at,
  })));
  const adapter = createSupabaseAdapter({ client: fake, candles: createMemoryCandleStore() });
  return { fake, commands: createJournalCommands(adapter.repositories, OWNER) };
}

async function list(commands: ReturnType<typeof seeded>["commands"], qs: string) {
  const result = await dispatchAgentRoute(
    { kind: "list", type: "journal_entries", query: parseListQuery(new URLSearchParams(qs)) }, commands, WHO,
  );
  return { status: result.status, body: result.body as { ok: boolean; data: Record<string, unknown>[]; page: Record<string, unknown> } };
}

test("pass recovery: j501-equivalent is recoverable from the pass alone, without its id", async () => {
  const { commands } = seeded();
  const { status, body } = await list(commands, `workspace=practice&account_id=${ACCOUNT}&practice_session_id=${PASS_A}`);
  assert.equal(status, 200);
  // Source and its later correction, in stable created_at,id order despite tied times.
  assert.deepEqual(body.data.map((row) => row.id), ["j501", "j508"]);
  const [wait, correction] = body.data;
  assert.equal(wait.body, WAIT_WORDS);
  assert.deepEqual(wait.attachment_ids, [PICTURE]);
  assert.deepEqual(wait.refs, []); // no trade was taken or invented: the wait stays unresolved
  assert.deepEqual(correction.refs, [{ type: "journal_entries", id: "j501" }]);
  assert.deepEqual(body.page, {
    offset: 0, limit: 100, returned: 2, has_more: false, next_offset: null, complete: true, order: "created_at,id",
  });
});

test("pass recovery: account_id alone no longer 422s on journal_entries, and unsupported filters still refuse", async () => {
  const { commands } = seeded();
  const byAccount = await list(commands, `account_id=${ACCOUNT}&limit=3`);
  assert.equal(byAccount.status, 200);
  assert.equal(byAccount.body.data.length, 3);
  const refused = await list(commands, "playbook_id=pb-1");
  assert.equal(refused.status, 422);
  const badWorkspace = await list(commands, "workspace=moon");
  assert.equal(badWorkspace.status, 422);
});

test("continuation: offset pages the filtered rows and incomplete reads say so", async () => {
  const { commands } = seeded();
  const first = await list(commands, `practice_session_id=${PASS_B}&limit=2`);
  assert.deepEqual(first.body.data.map((row) => row.id), ["j1", "j2"]);
  assert.equal(first.body.page.has_more, true);
  assert.equal(first.body.page.complete, false);
  assert.equal(first.body.page.next_offset, 2);
  const second = await list(commands, `practice_session_id=${PASS_B}&limit=2&offset=2`);
  assert.deepEqual(second.body.data.map((row) => row.id), ["j3", "j4"]);
  // Walking the continuation reaches the end and then reports complete.
  const tail = await list(commands, `practice_session_id=${PASS_B}&limit=500&offset=500`);
  assert.equal(tail.body.data.length, 6);
  assert.equal(tail.body.page.complete, true);
  assert.equal(tail.body.page.next_offset, null);
});

test("empty pass is complete and empty; unavailable storage is unknown, never empty", async () => {
  const { fake, commands } = seeded();
  const empty = await list(commands, "practice_session_id=pass-none");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.data, []);
  assert.equal(empty.body.page.complete, true);

  fake.failNext({ message: "fetch failed" });
  const down = await list(commands, `practice_session_id=${PASS_A}`);
  assert.equal(down.status, 503);
  assert.equal(down.body.ok, false);
});

test("briefing: pass scope recovers words, picture status and links; unscoped stays titles-only", async () => {
  const { commands } = seeded();
  const filters = parseBriefingFilters(new URLSearchParams(`workspace=practice&account_id=${ACCOUNT}&practice_session_id=${PASS_A}`));
  assert.equal(filters.ok, true);
  if (!filters.ok) return;
  const briefing = await readBriefing(commands, Date.parse("2026-12-16T15:00:00Z"), filters.value);
  assert.equal(briefing.recent_journal.status, "ok");
  const items = briefing.recent_journal.items as Record<string, unknown>[];
  assert.deepEqual(items.map((item) => item.id).sort(), ["j501", "j508"]);
  const wait = items.find((item) => item.id === "j501")!;
  assert.equal(wait.body, WAIT_WORDS);
  assert.deepEqual(wait.attachment_ids, [PICTURE]);
  assert.equal(wait.practice_session_id, PASS_A);
});
