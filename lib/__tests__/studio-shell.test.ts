import assert from "node:assert/strict";
import test from "node:test";
import {
  HOME_CONTINUE_CAP,
  STUDIO_DOCK,
  STUDIO_LIBRARY,
  STUDIO_ROOMS,
  inboxGroups,
  studioDestinationActive,
} from "../studio-shell.ts";
import type { AttentionCounts } from "../attention-counts.ts";

const counts = (over: Partial<AttentionCounts> = {}): AttentionCounts => ({
  memory_candidates: 1,
  unreviewed_trades: 2,
  unreviewed_plans: 3,
  untagged_trades: 4,
  system_warnings: 0,
  total: 10,
  ...over,
});

test("rooms and library absorb existing routes without renaming them", () => {
  const hrefs = [...STUDIO_ROOMS, ...STUDIO_LIBRARY].map((d) => d.href);
  for (const route of ["/today", "/practice", "/strategy-lab", "/experiences", "/playbooks", "/journal", "/review", "/development"]) {
    assert.ok(hrefs.includes(route), route);
  }
  assert.equal(new Set(hrefs).size, hrefs.length);
});

test("EYE has a door from Home: a Rooms entry in plain words", () => {
  const eye = STUDIO_ROOMS.find((d) => d.href === "/eye");
  assert.ok(eye, "/eye must be reachable from the Home Rooms list");
  assert.equal(eye.label, "EYE");
  assert.equal(eye.blurb, "Pictures and questions waiting on your judgment");
});

test("mobile dock is the docs/45 five, Home first", () => {
  assert.deepEqual(STUDIO_DOCK.map((d) => d.label), ["Home", "Today", "Experiences", "Inbox", "More"]);
});

test("active destination follows absorbed prefixes, Home only at root", () => {
  const trading = STUDIO_ROOMS[0];
  assert.equal(studioDestinationActive("/today", trading), true);
  assert.equal(studioDestinationActive("/trades/abc", trading), true);
  assert.equal(studioDestinationActive("/journal", trading), false);
  assert.equal(studioDestinationActive("/", STUDIO_DOCK[0]), true);
  assert.equal(studioDestinationActive("/today", STUDIO_DOCK[0]), false);
});

test("inbox groups by ask; unknown counts stay unknown, never zero", () => {
  const groups = inboxGroups(counts());
  assert.deepEqual(groups.map((g) => g.label), ["Judgment requested", "Ready", "Training", "Research proposal"]);
  assert.equal(groups[0].count, 6);
  assert.equal(groups[2].count, null);
  assert.equal(inboxGroups(counts({ unreviewed_trades: null }))[0].count, null);
});

test("home continue cap keeps home calm", () => {
  assert.equal(HOME_CONTINUE_CAP, 3);
});
