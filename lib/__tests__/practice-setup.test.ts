import test from "node:test";
import assert from "node:assert/strict";
import { resolvePracticeSetup } from "../practice-setup.ts";
import { NO_SETUP_ID } from "../playbooks.ts";

const setup = { id: "a+b / c", name: "Example", archived: false };
const state = { hydrated: true, playbooks: [setup, { ...setup, id: NO_SETUP_ID }, { ...setup, id: "old", archived: true }] };

test("plain Practice needs no playbook or hydration", () => {
  assert.equal(resolvePracticeSetup([], { ...state, hydrated: false }).kind, "plain");
});

test("a Binder link waits for hydration and resolves the decoded ID", () => {
  const ids = new URLSearchParams("setup=" + encodeURIComponent(setup.id)).getAll("setup");
  assert.equal(resolvePracticeSetup(ids, { ...state, hydrated: false }).kind, "loading");
  assert.deepEqual(resolvePracticeSetup(ids, state), { kind: "ready", setup });
});

test("unknown, archived, impulse, blank and ambiguous links cannot start an unclassified pass", () => {
  for (const ids of [["missing"], ["old"], [NO_SETUP_ID], [""], [setup.id, "old"]]) {
    assert.equal(resolvePracticeSetup(ids, state).kind, "unavailable");
  }
});
