import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ATTACHMENT_OWNER_TYPES, beginAttachmentUpload, commandsOwnerExists, confirmAttachmentUpload,
  deleteAttachment, discardPendingUpload, isOwnerType, listAttachments, OWNER_COLLECTION, saveChartAttachment, sanitizeSvg,
  type AttachmentDb, type AttachmentObjects,
} from "../agent/attachment-storage.ts";
import { deleteStoredAttachment } from "../plan-attachments-client.ts";
import { failResponse, json } from "../agent/attachment-route-kit.ts";
import { agentOk } from "../agent/http.ts";

const ID = "0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';

function fakes(opts: { rowError?: boolean; removeError?: boolean; objectExists?: boolean; existing?: boolean } = {}) {
  const calls: string[] = [];
  const db: AttachmentDb = {
    insert: async (row) => { calls.push(`insert:${row.kind}:${row.owner_type}`); return { error: opts.rowError ? { message: "x" } : null }; },
    listByOwner: async () => ({ data: [], error: null }),
    getById: async (id) => ({ data: opts.existing === false ? null : { id, storage_path: `u/${id}.svg` } as never, error: null }),
    deleteById: async () => { calls.push("delete-row"); return { error: null }; },
  };
  const objects: AttachmentObjects = {
    upload: async () => { calls.push("upload"); return { error: null }; },
    remove: async () => { calls.push("remove-object"); return { error: opts.removeError ? { message: "no" } : null }; },
    exists: async () => { calls.push("exists"); return { exists: opts.objectExists ?? true, error: null }; },
  };
  return { calls, db, objects };
}

test("swipe_decks is an attachment owner type checked outside the journal collections", async () => {
  assert.equal(isOwnerType("swipe_decks"), true);
  assert.ok((ATTACHMENT_OWNER_TYPES as readonly string[]).includes("swipe_decks"));
  // Not a journal collection: the route kit checks mogmine_swipe_decks
  // directly, and the journal-commands check must never claim one exists.
  assert.equal(OWNER_COLLECTION.swipe_decks, null);
  const viaJournal = commandsOwnerExists({ read: async () => ({ ok: true }) } as never);
  assert.equal(await viaJournal("swipe_decks", "deck-1:" + "a".repeat(64)), false);
});

test("svg sanitizer rejects active content", () => {
  assert.equal(sanitizeSvg(SVG).ok, true);
  for (const bad of [
    '<svg><script>1</script></svg>', '<svg onload="x()"></svg>', "<svg><a href='javascript:alert(1)'/></svg>",
    "<svg><foreignObject/></svg>", "<html></html>", "", '<svg><rect\nonclick = "x"/></svg>',
  ]) assert.equal(sanitizeSvg(bad).ok, false, bad);
});

test("saveChartAttachment checks owner, uploads, then inserts", async () => {
  const f = fakes();
  const base = { db: f.db, objects: f.objects, userId: "u", owner_type: "journal_entries" as const, owner_id: "e1", svg: SVG, manifest: { a: 1 }, newId: () => ID };
  const missing = await saveChartAttachment({ ...base, ownerExists: async () => false });
  assert.deepEqual(missing.ok ? null : missing.code, "not_found");
  assert.deepEqual(f.calls, []);
  const ok = await saveChartAttachment({ ...base, ownerExists: async () => true });
  assert.deepEqual(ok, { ok: true, attachment_id: ID });
  assert.deepEqual(f.calls, ["upload", "insert:chart_render:journal_entries"]);
  const big = await saveChartAttachment({ ...base, ownerExists: async () => true, manifest: { s: "x".repeat(33_000) } });
  assert.equal(big.ok, false);
});

test("saveChartAttachment removes the object when the row fails", async () => {
  const f = fakes({ rowError: true });
  const res = await saveChartAttachment({ db: f.db, objects: f.objects, ownerExists: async () => true, userId: "u", owner_type: "plans", owner_id: "p", svg: SVG, manifest: {}, newId: () => ID });
  assert.equal(res.ok, false);
  assert.deepEqual(f.calls, ["upload", "insert:chart_render:plans", "remove-object"]);
});

test("deleteAttachment deletes the row first (authoritative) and reports the object outcome honestly", async () => {
  const f = fakes();
  assert.deepEqual(await deleteAttachment(f.db, f.objects, ID), { ok: true, object_removed: true });
  assert.deepEqual(f.calls, ["delete-row", "remove-object"]);
  // A failed object removal does not resurrect or block the delete; it is reported, not hidden.
  const g = fakes({ removeError: true });
  assert.deepEqual(await deleteAttachment(g.db, g.objects, ID), { ok: true, object_removed: false, object_error: "no" });
  assert.deepEqual(g.calls, ["delete-row", "remove-object"]);
  assert.equal((await deleteAttachment(f.db, f.objects, "../x")).ok, false);
});

test("beginAttachmentUpload verifies the owner, refuses svg, and writes NO row (pending is invisible)", async () => {
  const f = fakes();
  const base = { ownerExists: async () => true, userId: "u", owner_type: "goals" as const, owner_id: "g1", id: ID, mime_type: "image/png", byte_size: 10 };
  assert.deepEqual(await beginAttachmentUpload(base), { ok: true, storage_path: `u/${ID}.png`, status: "pending" });
  assert.deepEqual(f.calls, []); // no insert, no upload: nothing a reader could see
  assert.equal((await beginAttachmentUpload({ ...base, ownerExists: async () => false })).ok, false);
  assert.equal((await beginAttachmentUpload({ ...base, mime_type: "image/svg+xml" })).ok, false);
  assert.equal((await beginAttachmentUpload({ ...base, byte_size: 5 * 1024 * 1024 + 1 })).ok, false);
});

test("confirmAttachmentUpload writes the row only once the object is confirmed in storage", async () => {
  const base = { ownerExists: async () => true, userId: "u", owner_type: "goals" as const, owner_id: "g1", id: ID, mime_type: "image/png", byte_size: 10, captured_at: "2026-12-01T00:00:00Z" };
  const missing = fakes({ objectExists: false, existing: false });
  const pending = await confirmAttachmentUpload({ ...base, db: missing.db, objects: missing.objects });
  assert.equal(pending.ok, false);
  assert.equal(!pending.ok && pending.code, "pending");
  assert.deepEqual(missing.calls, ["exists"]); // no row written while the object is unconfirmed
  const present = fakes({ existing: false });
  assert.deepEqual(await confirmAttachmentUpload({ ...base, db: present.db, objects: present.objects }), { ok: true, attachment_id: ID, status: "ready" });
  assert.deepEqual(present.calls, ["exists", "insert:chart_screenshot:goals"]);
});

test("discardPendingUpload removes the pending object and never touches rows", async () => {
  const f = fakes();
  assert.deepEqual(await discardPendingUpload(f.objects, { userId: "u", id: ID, mime_type: "image/png" }), { ok: true });
  assert.deepEqual(f.calls, ["remove-object"]);
  assert.equal((await discardPendingUpload(f.objects, { userId: "u", id: ID, mime_type: "image/svg+xml" })).ok, false);
});

test("listAttachments stamps every stored row ready", async () => {
  const f = fakes();
  f.db.listByOwner = async () => ({ data: [{ id: ID } as never], error: null });
  const listed = await listAttachments(f.db, { owner_type: "plans", owner_id: "p" });
  assert.equal(listed.ok, true);
  assert.equal(listed.ok && listed.attachments[0].status, "ready");
});

test("owner existence goes through the command layer for every owner type", async () => {
  const seen: string[] = [];
  const exists = commandsOwnerExists({ read: async (k, id) => { seen.push(`${String(k)}:${id}`); return { ok: true }; } });
  assert.equal(await exists("memories", "m1"), true);
  assert.equal(await exists("week_reviews", "week-review-2026-W49"), true);
  assert.equal(await exists("daily_reviews", "d1"), true);
  assert.deepEqual(seen, ["memories:m1", "week_reviews:week-review-2026-W49", "daily_reviews:d1"]);
});

test("client delete removes the row first (authoritative), then the object, and reports its outcome", async () => {
  const calls: string[] = [];
  const backend = { removeObject: async () => { calls.push("obj"); return { error: null }; }, deleteRow: async () => { calls.push("row"); return { error: null }; } };
  assert.deepEqual(await deleteStoredAttachment(backend as never, { id: ID, storage_path: "u/x.png" }), { ok: true, object_removed: true });
  assert.deepEqual(calls, ["row", "obj"]);
  const stuck = { removeObject: async () => ({ error: { message: "gone" } }), deleteRow: async () => ({ error: null }) };
  assert.deepEqual(await deleteStoredAttachment(stuck as never, { id: ID, storage_path: "u/x.png" }), { ok: true, object_removed: false });
  const rowStuck = { removeObject: async () => ({ error: null }), deleteRow: async () => ({ error: { message: "rls" } }) };
  assert.equal((await deleteStoredAttachment(rowStuck as never, { id: ID, storage_path: "u/x.png" })).ok, false);
});

test("migration text: owner types, svg-only-for-render, manifest cap, delete policies", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261201210358_mogmine_w13_week_reviews_attachments.sql", import.meta.url), "utf8");
  for (const needle of ["owner_type text not null default 'plans'", "'chart_render'", "pg_column_size(manifest) <= 32768", "image/svg+xml",
    "mogmine_plan_attachments_owner_delete", "mogmine_plan_attachment_objects_owner_delete", "for delete"]) assert.ok(sql.includes(needle), needle);
});

test("migration text: the eye_items migration widened the owner_type constraint to the then-current code list", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261218134500_mogmine_eye_items_attachments.sql", import.meta.url), "utf8");
  const match = sql.match(/check \(owner_type in \(([^)]*)\)\)/);
  assert.ok(match, "the migration restates the owner_type check constraint");
  const listed = [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  // That migration predates swipe_decks; its list is the code list of its day.
  assert.deepEqual(listed, [...ATTACHMENT_OWNER_TYPES].filter((x) => x !== "swipe_decks").sort());
});

test("migration text: the swipe trainer migration widens the owner_type constraint to the code list", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261225011500_mogmine_swipe_trainer.sql", import.meta.url), "utf8");
  const match = sql.match(/check \(owner_type in \(([^)]*)\)\)/);
  assert.ok(match, "the migration restates the owner_type check constraint");
  const listed = [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  // The database list and the code list must agree exactly, or an upload the
  // code accepts is rejected at insert (eye_items was, before its migration).
  assert.deepEqual(listed, [...ATTACHMENT_OWNER_TYPES].sort());
});

test("route kit unwraps AgentResponse envelopes instead of serializing them", async () => {
  // Regression: the attachment routes handed agentOk/agentFail envelopes to a
  // serializer that shipped {status, body, headers} as the JSON body with
  // HTTP 200, so no client could read a success. The kit must respond the
  // way lib/agent/handle.ts does - envelope body on top, envelope status as
  // the HTTP status.
  const ok = json(agentOk({ attachment_id: ID, status: "pending" }));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, data: { attachment_id: ID, status: "pending" } });
  const fail = failResponse(503, "unavailable", "Attachments are not configured.");
  assert.equal(fail.status, 503);
  assert.deepEqual(await fail.json(), { ok: false, error: { code: "unavailable", message: "Attachments are not configured." } });
});

test("migration text: the grants migration grants exactly the privileges the policies govern", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261218140351_mogmine_plan_attachments_grants.sql", import.meta.url), "utf8");
  const grants = sql.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("grant "));
  // The three RLS policies on mogmine_plan_attachments govern select, insert
  // and delete for authenticated; service_role is the agent API route to the
  // table. The grant list must be exactly those two statements - no update
  // (attachments are immutable), no extra role, no extra privilege.
  assert.deepEqual(grants.sort(), [
    "grant select, insert, delete on table public.mogmine_plan_attachments to authenticated;",
    "grant select, insert, delete on table public.mogmine_plan_attachments to service_role;",
  ]);
});

test("eye_items is an owner type whose uploads still require an existing owner", async () => {
  assert.equal(isOwnerType("eye_items"), true);
  const f = fakes();
  const base = {
    objects: f.objects, userId: "u", owner_type: "eye_items" as const, owner_id: "w54-floored-stops",
    id: ID, mime_type: "image/png", byte_size: 1234,
  };
  const denied = await beginAttachmentUpload({ ...base, ownerExists: async () => false });
  assert.equal(denied.ok, false);
  const begun = await beginAttachmentUpload({ ...base, ownerExists: async () => true });
  assert.equal(begun.ok, true);
  if (begun.ok) assert.equal(begun.storage_path, `u/${ID}.png`);
  // eye_items has no journal collection, so the journal-commands check alone can
  // never prove one exists — the route kit checks mogmine_eye_items directly.
  const viaCommands = commandsOwnerExists({ read: async () => ({ ok: true }) });
  assert.equal(await viaCommands("eye_items", "w54-floored-stops"), false);
});
