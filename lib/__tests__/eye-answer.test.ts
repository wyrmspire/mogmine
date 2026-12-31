import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { saveEyeAnswer, type EyeAnswerClient } from "../eye/answer.ts";
import type { EyeAnswerInput } from "../eye/model.ts";

// The page side of mogmine_eye_answer, against a stand-in that follows the same rule as the SQL. The SQL itself was
// run in a real Postgres engine by hand; see the pull request.

const said = (choice: string): EyeAnswerInput => ({ choice, freeText: null, explanation: null, assistance: "unknown" });

function server() {
  const answers: string[] = [];
  const client: EyeAnswerClient = {
    async rpc(fn, args) {
      assert.equal(fn, "mogmine_eye_answer");
      const { p_expected_revision: seen, ...words } = args;
      const key = JSON.stringify(words);
      if (answers.length === seen) answers.push(key);
      else if (answers.length !== Number(seen) + 1 || answers.at(-1) !== key) return { data: null, error: { code: "40001" } };
      return { data: answers.length, error: null };
    },
  };
  return { answers, client };
}

test("two answers racing on one item: one saves, the other is told to look first", async () => {
  const { answers, client } = server();
  const [first, second] = await Promise.all([saveEyeAnswer(client, "q", 0, said("yes")), saveEyeAnswer(client, "q", 0, said("no"))]);
  assert.deepEqual(first, { ok: true, revision: 1 });
  assert.ok(!second.ok && second.reload);
  assert.match(second.message, /newer answer landed first.*draft text is still here/i);
  assert.equal(answers.length, 1);
  assert.deepEqual(await saveEyeAnswer(client, "q", 1, said("no")), { ok: true, revision: 2 }, "after the reload it saves as a correction");
});

test("a reply lost after the save never claims nothing was stored, and trying again stores it once", async () => {
  const { answers, client } = server();
  let lose = true;
  const flaky: EyeAnswerClient = {
    async rpc(fn, args) {
      const reply = await client.rpc(fn, args);
      if (lose) { lose = false; throw new Error("network"); }
      return reply;
    },
  };
  const first = await saveEyeAnswer(flaky, "q", 0, said("yes"));
  assert.ok(!first.ok && !first.reload);
  assert.doesNotMatch(first.message, /nothing was/);
  assert.deepEqual(await saveEyeAnswer(flaky, "q", 0, said("yes")), { ok: true, revision: 1 });
  assert.equal(answers.length, 1);
});

test("other failures keep the draft and do not reload", async () => {
  const reply = (data: unknown, code?: string): EyeAnswerClient => ({ rpc: async () => ({ data, error: code ? { code } : null }) });
  const missing = await saveEyeAnswer(reply(null, "PGRST202"), "q", 0, said("yes"));
  assert.ok(!missing.ok && !missing.reload && /database needs an update/.test(missing.message));
  for (const client of [reply(null, "42501"), reply(null), reply("1")]) {
    const result = await saveEyeAnswer(client, "q", 0, said("yes"));
    assert.ok(!result.ok && !result.reload);
  }
});

test("the page never works out an answer number or writes the answers table", () => {
  const page = fs.readFileSync(new URL("../../components/EyeScreen.tsx", import.meta.url), "utf8");
  assert.match(page, /saveEyeAnswer\(db, item\.id, item\.answer\?\.revision \?\? 0/);
  assert.doesNotMatch(page, /mogmine_eye_answers"\)\s*\.insert|23505|status: "answered"/);
});
