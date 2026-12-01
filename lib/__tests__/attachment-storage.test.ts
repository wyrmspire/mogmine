import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  commandsOwnerExists, deleteAttachment, saveAttachment, saveChartAttachment, sanitizeSvg,
  type AttachmentDb, type AttachmentObjects,
} from "../agent/attachment-storage.ts";
import { deleteStoredAttachment } from "../plan-attachments-client.ts";

const ID = "0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';

function fakes(opts: { rowError?: boolean; removeError?: boolean } = {}) {
  const calls: string[] = [];
  const db: AttachmentDb = {
    insert: async (row) => { calls.push(`insert:${row.kind}:${row.owner_type}`); return { error: opts.rowError ? { message: "x" } : null }; },
    listByOwner: async () => ({ data: [], error: null }),
    getById: async (id) => ({ data: { id, storage_path: `u/${id}.svg` } as never, error: null }),
    deleteById: async () => { calls.push("delete-row"); return { error: null }; },
  };
  const objects: AttachmentObjects = {
    upload: async () => { calls.push("upload"); return { error: null }; },
    remove: async () => { calls.push("remove-object"); return { error: opts.removeError ? { message: "no" } : null }; },
  };
  return { calls, db, objects };
}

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

test("deleteAttachment removes the object before the row and keeps the row if removal fails", async () => {
  const f = fakes();
  assert.deepEqual(await deleteAttachment(f.db, f.objects, ID), { ok: true });
  assert.deepEqual(f.calls, ["remove-object", "delete-row"]);
  const g = fakes({ removeError: true });
  assert.equal((await deleteAttachment(g.db, g.objects, ID)).ok, false);
  assert.deepEqual(g.calls, ["remove-object"]);
  assert.equal((await deleteAttachment(f.db, f.objects, "../x")).ok, false);
});

test("saveAttachment verifies the owner and refuses svg screenshots", async () => {
  const f = fakes();
  const base = { db: f.db, userId: "u", owner_type: "goals" as const, owner_id: "g1", id: ID, mime_type: "image/png", byte_size: 10, captured_at: "2026-12-01T00:00:00Z" };
  assert.equal((await saveAttachment({ ...base, ownerExists: async () => false })).ok, false);
  assert.equal((await saveAttachment({ ...base, mime_type: "image/svg+xml", ownerExists: async () => true })).ok, false);
  assert.equal((await saveAttachment({ ...base, ownerExists: async () => true })).ok, true);
});

test("owner existence goes through the command layer for every owner type", async () => {
  const seen: string[] = [];
  const exists = commandsOwnerExists({ read: async (k, id) => { seen.push(`${String(k)}:${id}`); return { ok: true }; } });
  assert.equal(await exists("memories", "m1"), true);
  assert.equal(await exists("week_reviews", "week-review-2026-W49"), true);
  assert.equal(await exists("daily_reviews", "d1"), true);
  assert.deepEqual(seen, ["memories:m1", "week_reviews:week-review-2026-W49", "daily_reviews:d1"]);
});

test("client delete removes the object before the row", async () => {
  const calls: string[] = [];
  const backend = { removeObject: async () => { calls.push("obj"); return { error: null }; }, deleteRow: async () => { calls.push("row"); return { error: null }; } };
  assert.deepEqual(await deleteStoredAttachment(backend as never, { id: ID, storage_path: "u/x.png" }), { ok: true });
  assert.deepEqual(calls, ["obj", "row"]);
});

test("migration text: owner types, svg-only-for-render, manifest cap, delete policies", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261202000000_mogmine_w13_week_reviews_attachments.sql", import.meta.url), "utf8");
  for (const needle of ["owner_type text not null default 'plans'", "'chart_render'", "pg_column_size(manifest) <= 32768", "image/svg+xml",
    "mogmine_plan_attachments_owner_delete", "mogmine_plan_attachment_objects_owner_delete", "for delete"]) assert.ok(sql.includes(needle), needle);
});
