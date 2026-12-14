import assert from "node:assert/strict";
import { test } from "node:test";
import { buildResearchPrompt } from "../scenario/research-prompt.ts";

const SHA = "c".repeat(64);
const ID = "scn-2026-12-14-a1";

test("prompt pins scenario, gate answer and seal into both commands", () => {
  const prompt = buildResearchPrompt({
    scenarioId: ID, responseRevision: 2, revealSha256: SHA,
  });
  assert.ok(prompt);
  // The agent retrieves the actual chart and aftermath, not just words.
  assert.match(prompt, new RegExp(`mog scenario show --api <base-url> --scenario ${ID}`));
  assert.match(prompt, new RegExp(`mog scenario reveal --api <base-url> --scenario ${ID}`));
  assert.match(prompt, /gate-answer revision 2 named above/);
  assert.match(prompt, /stop and say so/);
  assert.match(prompt, new RegExp(`mog scenario record --api <base-url> --scenario ${ID}`));
  assert.match(prompt, new RegExp(`mog scenario note --api <base-url> --scenario ${ID}`));
  assert.match(prompt, /--response-revision 2 /);
  assert.match(prompt, new RegExp(`--reveal-sha256 ${SHA}`));
  // Attribution and correction travel; the agent never speaks as Chris.
  assert.match(prompt, /--author <your name>/);
  assert.match(prompt, /never as Chris's words/);
  assert.match(prompt, /--corrects-revision <n>/);
  // Judgment vs outcome, challenge over agreement.
  assert.match(prompt, /Challenge the call, don't just agree/);
  assert.match(prompt, /Judgment and\s+outcome stay separate/);
});

test("malformed pins fail closed instead of prompting against a wrong card", () => {
  assert.equal(buildResearchPrompt({
    scenarioId: "x; rm -rf /", responseRevision: 2, revealSha256: SHA,
  }), null);
  assert.equal(buildResearchPrompt({
    scenarioId: "", responseRevision: 2, revealSha256: SHA,
  }), null);
  assert.equal(buildResearchPrompt({
    scenarioId: ID, responseRevision: 0, revealSha256: SHA,
  }), null);
  assert.equal(buildResearchPrompt({
    scenarioId: ID, responseRevision: 1.5, revealSha256: SHA,
  }), null);
  assert.equal(buildResearchPrompt({
    scenarioId: ID, responseRevision: 2, revealSha256: "not-a-pin",
  }), null);
  assert.equal(buildResearchPrompt({
    scenarioId: ID, responseRevision: 2, revealSha256: SHA.toUpperCase(),
  }), null);
});
