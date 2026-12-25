import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("../../app/api/v1/swipe/judgments/route.ts", import.meta.url), "utf8");

test("POST returns the bad-JSON response instead of parsing it as a judgment body", () => {
  const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function DELETE"));
  // readJson answers a 400 bad_json Response for malformed JSON; POST must
  // hand that response back (as DELETE does) before the body is parsed.
  assert.match(post, /const body = await readJson\(request\);\s*if \(body instanceof Response\) return body;/);
  assert.match(post, /parseSwipeJudgmentInput\(body\)/);
  assert.doesNotMatch(post, /parseSwipeJudgmentInput\(await readJson/);
});
