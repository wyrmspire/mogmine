// docs/47: EYE model — vocabularies, submission validation, row folding,
// queue order (blocking first, then age), unseen counting, category
// grouping, and the What-changed feed merge. Pure: no SDK, no I/O.
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEyeAnswerInput, parseEyeChangeInput, parseEyeItemInput, parseEyeRevisionInput,
} from "../eye/model.ts";
import { readFileSync } from "node:fs";
import {
  eyeFeedEntries, foldEyeChanges, foldEyeItems, groupEyeQueue, pictureVerdictViewable,
  sortEyeQueue, unseenCount,
} from "../eye/view.ts";

const T = (day: number) => `2026-12-${String(day).padStart(2, "0")}T12:00:00.000Z`;

function itemRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "item-1", agent: "Tappy", category: "picture_verdict", priority: "normal",
    question: "Does this look right?", detail: null, options: null, artifact: null,
    status: "awaiting", seen_at: null, answered_at: null, created_at: T(10),
    ...over,
  };
}

function answerRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    item_id: "item-1", revision: 1, choice: "looks_right", free_text: null,
    explanation: "Reads clean.", assistance: "independent", created_at: T(11),
    ...over,
  };
}

function revisionRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    item_id: "item-1", revision: 1, agent: "Tappy", body: "Shipped the fix.",
    ref: "mogmine#390", created_at: T(12), ...over,
  };
}

test("submission validation enforces the category and priority vocabularies", () => {
  const good = parseEyeItemInput({
    id: "w4-pick", agent: "Tappy", category: "definition_pick", question: "Which one?",
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.value.priority, "normal"); // honest default when omitted
    assert.equal(good.value.options?.length, 2);
  }
  const badCategory = parseEyeItemInput({ id: "x", agent: "Tappy", category: "vibes", question: "?" });
  assert.equal(badCategory.ok, false);
  const badPriority = parseEyeItemInput({
    id: "x", agent: "Tappy", category: "other", priority: "urgent!!", question: "?",
  });
  assert.equal(badPriority.ok, false);
  const badId = parseEyeItemInput({ id: "has space", agent: "Tappy", category: "other", question: "?" });
  assert.equal(badId.ok, false);
});

test("options need unique slug ids and labels; artifacts need a real reference", () => {
  const dup = parseEyeItemInput({
    id: "x", agent: "Tappy", category: "definition_pick", question: "?",
    options: [{ id: "a", label: "A" }, { id: "a", label: "A again" }],
  });
  assert.equal(dup.ok, false);
  const badArtifact = parseEyeItemInput({
    id: "x", agent: "Tappy", category: "picture_verdict", question: "?",
    artifact: { kind: "specimen", ref: "" },
  });
  assert.equal(badArtifact.ok, false);
  const badImage = parseEyeItemInput({
    id: "x", agent: "Tappy", category: "picture_verdict", question: "?",
    artifact: { kind: "specimen", ref: "spec", imageUrl: "http://insecure.example/x.png" },
  });
  assert.equal(badImage.ok, false);
});

test("an answer needs a choice or a suggestion; absent assistance is unknown, never independent", () => {
  assert.equal(parseEyeAnswerInput({}).ok, false);
  assert.equal(parseEyeAnswerInput({ explanation: "only a why" }).ok, false);
  const picked = parseEyeAnswerInput({ choice: "b", explanation: "because" });
  assert.equal(picked.ok, true);
  if (picked.ok) assert.equal(picked.value.assistance, "unknown");
  const own = parseEyeAnswerInput({ choice: "b", assistance: "independent" });
  assert.equal(own.ok, true);
  if (own.ok) assert.equal(own.value.assistance, "independent");
  const helped = parseEyeAnswerInput({ freeText: "my own words", assistance: "assisted" });
  assert.equal(helped.ok, true);
  const untracked = parseEyeAnswerInput({ freeText: "my own words", assistance: "unknown" });
  assert.equal(untracked.ok, true);
  assert.equal(parseEyeAnswerInput({ freeText: "x", assistance: "ghosted" }).ok, false);
});

test("fold: a correction at revision 1001 is the current answer, and truncation is flagged", () => {
  // Astra's static case 1 at the fold: the correction sits past any
  // global oldest-first window; folded from a per-item latest-first
  // fetch it must still govern.
  const many = Array.from({ length: 1001 }, (_, i) =>
    answerRow({ revision: i + 1, choice: i === 1000 ? "wrong" : "looks_right", created_at: T(11) }));
  const items = foldEyeItems([itemRow({ status: "answered", answered_at: T(13) })], many, []);
  assert.ok(items);
  assert.equal(items[0].answer?.revision, 1001);
  assert.equal(items[0].answer?.choice, "wrong");
  assert.equal(items[0].answerCount, 1001);
  assert.equal(items[0].answersTruncated, false);
  const flagged = foldEyeItems(
    [itemRow()], [answerRow()], [],
    new Map([["item-1", { answersTruncated: true, revisionsTruncated: true }]]),
  );
  assert.ok(flagged);
  assert.equal(flagged[0].answersTruncated, true);
  assert.equal(flagged[0].revisionsTruncated, true);
});

test("revision and change inputs validate their shapes", () => {
  assert.equal(parseEyeRevisionInput({ agent: "Tappy", body: "Did the thing." }).ok, true);
  assert.equal(parseEyeRevisionInput({ agent: "Tappy" }).ok, false);
  const change = parseEyeChangeInput({
    id: "chg-1", agent: "Tappy", title: "Shipped", refKind: "pr", ref: "mogmine#390", eyeItemId: "item-1",
  });
  assert.equal(change.ok, true);
  assert.equal(parseEyeChangeInput({ id: "c", agent: "T", title: "x", refKind: "tweet" }).ok, false);
});

test("fold: latest answer wins, choice resolves to its label, revisions stay in order", () => {
  const items = foldEyeItems(
    [itemRow({
      options: [{ id: "looks_right", label: "Looks right" }, { id: "wrong", label: "Wrong" }],
      status: "answered", answered_at: T(13), seen_at: T(11),
    })],
    [answerRow(), answerRow({ revision: 2, choice: "wrong", explanation: "On reflection.", created_at: T(13) })],
    [revisionRow({ revision: 2, body: "Second." }), revisionRow({ revision: 1, body: "First." })],
  );
  assert.ok(items);
  assert.equal(items[0].answer?.choice, "wrong");
  assert.equal(items[0].answer?.choiceLabel, "Wrong");
  assert.equal(items[0].answerCount, 2);
  assert.deepEqual(items[0].revisions.map((r) => r.body), ["First.", "Second."]);
});

test("fold refuses malformed rows instead of guessing", () => {
  assert.equal(foldEyeItems([itemRow({ category: "vibes" })], [], []), null);
  assert.equal(foldEyeItems([itemRow()], [answerRow({ assistance: "ghosted" })], []), null);
  assert.equal(foldEyeItems("nope", [], []), null);
  assert.equal(foldEyeChanges([{ id: "c" }]), null);
});

test("queue sorts blocking first, then by age; answered trail by recency", () => {
  const items = foldEyeItems([
    itemRow({ id: "whenever-old", priority: "whenever", created_at: T(1) }),
    itemRow({ id: "normal-new", priority: "normal", created_at: T(9) }),
    itemRow({ id: "blocking-new", priority: "blocking", created_at: T(8) }),
    itemRow({ id: "blocking-old", priority: "blocking", created_at: T(2) }),
    itemRow({ id: "done", status: "answered", answered_at: T(14), seen_at: T(13) }),
  ], [], []);
  assert.ok(items);
  assert.deepEqual(
    sortEyeQueue(items).map((i) => i.id),
    ["blocking-old", "blocking-new", "normal-new", "whenever-old", "done"],
  );
});

test("unseen counts items never opened; opening or answering clears the marker", () => {
  const items = foldEyeItems([
    itemRow({ id: "a" }),
    itemRow({ id: "b", seen_at: T(11) }),
    itemRow({ id: "c", status: "answered", seen_at: T(11), answered_at: T(12) }),
  ], [], []);
  assert.ok(items);
  assert.equal(unseenCount(items), 1);
});

test("grouping follows the vocabulary order and skips empty kinds", () => {
  const items = foldEyeItems([
    itemRow({ id: "t1", category: "trading_question" }),
    itemRow({ id: "p1", category: "picture_verdict" }),
    itemRow({ id: "p2", category: "picture_verdict" }),
  ], [], []);
  assert.ok(items);
  const groups = groupEyeQueue(items);
  assert.deepEqual(groups.map((g) => g.category), ["picture_verdict", "trading_question"]);
  assert.equal(groups[0].items.length, 2);
});

test("the feed merges change notices with item revisions, newest first, linked", () => {
  const items = foldEyeItems(
    [itemRow({ id: "item-1", question: "Fix the label?" })],
    [],
    [revisionRow({ created_at: T(12) })],
  );
  const changes = foldEyeChanges([{
    id: "chg-1", agent: "Tappy", title: "Label fix shipped", body: null,
    ref_kind: "pr", ref: "mogmech#7", eye_item_id: "item-1", created_at: T(13),
  }]);
  assert.ok(items && changes);
  const feed = eyeFeedEntries(items, changes);
  assert.deepEqual(feed.map((e) => e.kind), ["change", "revision"]);
  assert.equal(feed[0].refLabel, "pr mogmech#7");
  assert.equal(feed[0].eyeQuestion, "Fix the label?");
  assert.equal(feed[1].eyeItemId, "item-1");
});

test("artifact images: multi-image stored pictures validate, unsafe paths refuse", () => {
  const good = parseEyeItemInput({
    id: "w54", agent: "Tappy", category: "picture_verdict", question: "Do they look right?",
    artifact: {
      kind: "specimen", ref: "MogMech W54",
      images: [
        { label: "Feb 2 long", storagePath: "u/e5400001-0000-4000-8000-000000000001.png" },
        { label: "May 1 short", storagePath: "u/e5400002-0000-4000-8000-000000000002.png" },
      ],
    },
  });
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.value.artifact?.images?.length, 2);
  for (const bad of ["../secret.png", "/abs.png", "u\\win.png", "https://x/y.png"]) {
    const res = parseEyeItemInput({
      id: "w54", agent: "Tappy", category: "picture_verdict", question: "?",
      artifact: { kind: "specimen", ref: "r", images: [{ label: "x", storagePath: bad }] },
    });
    assert.equal(res.ok, false, bad);
  }
  const folded = foldEyeItems(
    [itemRow({ artifact: { kind: "specimen", ref: "r", images: [{ label: "a", storagePath: "u/x.png" }] } })], [], []);
  assert.equal(folded?.[0]?.artifact?.images?.[0]?.storagePath, "u/x.png");
  const badFold = foldEyeItems(
    [itemRow({ artifact: { kind: "specimen", ref: "r", images: [{ label: "a", storagePath: "../x.png" }] } })], [], []);
  assert.equal(badFold, null);
});

test("built-in picture answer paths are reserved and fold to their labels", () => {
  const reserved = parseEyeItemInput({
    id: "w54", agent: "Tappy", category: "picture_verdict", question: "?",
    options: [{ id: "cant_tell_picture", label: "mine" }],
  });
  assert.equal(reserved.ok, false);
  const options = [{ id: "looks_right", label: "Looks right" }];
  const cantTell = foldEyeItems([itemRow({ options })], [answerRow({ choice: "cant_tell_picture" })], []);
  assert.equal(cantTell?.[0]?.answer?.choiceLabel, "Can't tell from this picture");
  const unavailable = foldEyeItems([itemRow({ options })], [answerRow({ choice: "picture_unavailable" })], []);
  assert.equal(unavailable?.[0]?.answer?.choiceLabel, "Picture unavailable");
});

test("picture gate: verdicts require an actually viewable picture, not just an attached one", () => {
  const two = {
    kind: "specimen", ref: "r",
    images: [
      { label: "a", storagePath: "u/a.png" },
      { label: "b", storagePath: "u/b.png" },
    ],
  };
  // No artifact, and a reference-only artifact, are never judgeable.
  assert.equal(pictureVerdictViewable(null, {}), false);
  assert.equal(pictureVerdictViewable({ kind: "specimen", ref: "r" }, {}), false);
  // Attached but unresolved (still loading) withholds the verdicts.
  assert.equal(pictureVerdictViewable(two, {}), false);
  assert.equal(pictureVerdictViewable(two, { "u/a.png": "viewable" }), false);
  // Attached but failed to load withholds them exactly like a missing picture.
  assert.equal(pictureVerdictViewable(two, { "u/a.png": "viewable", "u/b.png": "failed" }), false);
  assert.equal(pictureVerdictViewable(two, { "u/a.png": "failed", "u/b.png": "failed" }), false);
  // A multi-image item is judgeable only when the whole set is viewable.
  assert.equal(pictureVerdictViewable(two, { "u/a.png": "viewable", "u/b.png": "viewable" }), true);
  // A public imageUrl counts once it has loaded, and not before or on error.
  const pub = { kind: "chart", ref: "r", imageUrl: "https://x/y.png" };
  assert.equal(pictureVerdictViewable(pub, {}), false);
  assert.equal(pictureVerdictViewable(pub, { "https://x/y.png": "failed" }), false);
  assert.equal(pictureVerdictViewable(pub, { "https://x/y.png": "viewable" }), true);
});

test("seed text: the owner is pinned to the Proton login, never counted", () => {
  const sql = readFileSync(new URL("../../supabase/seeds/eye-seed.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("7900dd36-3527-4405-b92e-a52ab103b950"), "seed pins the Proton owner id");
  assert.ok(!sql.includes("exactly one"), "the exactly-one-allowed-user guard is gone");
  assert.ok(sql.includes("is not a mogmine_allowed_users row"), "seed refuses when the pinned owner is absent");
});
