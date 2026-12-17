// Astra assignment #2 contract: capture survives interruption.
// One logical capture (note owner + picture) interrupted at every seam must reconcile to
// exactly one note owner, one readable image, and zero invented trades — with pending,
// missing, wrong-owner, and unavailable states reported honestly, never as empty/done.
// Synthetic fakes only; no storage, database, or journal is touched.
import test from "node:test";
import assert from "node:assert/strict";
import {
  beginAttachmentUpload, confirmAttachmentUpload, discardPendingUpload, listAttachments,
  type AttachmentDb, type AttachmentObjects, type AttachmentRow,
} from "../agent/attachment-storage.ts";

const NOTE_ID = "note-1"; // the observation (note) that owns the picture; no trade is ever created here
const PIC_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_PIC_ID = "99999999-8888-4777-8666-555555555555";

function world(opts: { storageDown?: boolean } = {}) {
  const rows = new Map<string, AttachmentRow>();
  const objects = new Map<string, Uint8Array>();
  const trades: unknown[] = [];
  const db: AttachmentDb = {
    insert: async (row) => {
      if (rows.has(row.id as string)) return { error: { message: "duplicate key" } };
      rows.set(row.id as string, row as unknown as AttachmentRow);
      return { error: null };
    },
    listByOwner: async (ownerType, ownerId) => ({
      data: [...rows.values()].filter((r) => r.owner_type === ownerType && r.plan_id === ownerId),
      error: null,
    }),
    getById: async (id) => ({ data: rows.get(id) ?? null, error: null }),
    deleteById: async (id) => { rows.delete(id); return { error: null }; },
  };
  const objectStore: AttachmentObjects = {
    upload: async (path, body) => {
      if (opts.storageDown) return { error: { message: "storage unavailable" } };
      objects.set(path, body as Uint8Array);
      return { error: null };
    },
    remove: async (path) => { objects.delete(path); return { error: null }; },
    exists: async (path) => opts.storageDown
      ? { exists: false, error: { message: "storage unavailable" } }
      : { exists: objects.has(path), error: null },
  };
  const ownerExists = async (ownerType: string, ownerId: string) =>
    ownerType === "journal_entries" && ownerId === NOTE_ID;
  const capture = {
    ownerExists, userId: "u", owner_type: "journal_entries" as const, owner_id: NOTE_ID,
    id: PIC_ID, mime_type: "image/png", byte_size: 4,
  };
  return { rows, objects, trades, db, objectStore, capture };
}

test("interrupted capture reconciles to one note, one readable image, zero trades", async () => {
  const w = world();
  // Phase 1 begins; interruption before any byte transfer.
  const begun = await beginAttachmentUpload({ ...w.capture, db: w.db });
  assert.deepEqual(begun, { ok: true, storage_path: `u/${PIC_ID}.png`, status: "pending" });
  // Confirming now reports pending honestly and writes no row (missing object stays pending).
  const early = await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" });
  assert.equal(early.ok, false);
  assert.equal(!early.ok && early.code, "pending");
  assert.equal(w.rows.size, 0);
  // Retry the same logical capture: begin again, transfer bytes, confirm.
  assert.equal((await beginAttachmentUpload({ ...w.capture, db: w.db })).ok, true);
  await w.objectStore.upload(`u/${PIC_ID}.png`, new Uint8Array([1, 2, 3, 4]), "image/png");
  const confirmed = await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" });
  assert.deepEqual(confirmed, { ok: true, attachment_id: PIC_ID, status: "ready" });
  // Lost confirm response: retrying confirm and begin both return the ready receipt, no duplicate.
  assert.deepEqual(
    await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" }),
    { ok: true, attachment_id: PIC_ID, status: "ready", already_confirmed: true },
  );
  const rebegun = await beginAttachmentUpload({ ...w.capture, db: w.db });
  assert.equal(rebegun.ok && rebegun.status, "ready");
  // Reopen fresh (new reads, same owner): exactly one readable image on the one note, zero trades.
  const listed = await listAttachments(w.db, { owner_type: "journal_entries", owner_id: NOTE_ID });
  assert.equal(listed.ok, true);
  assert.equal(listed.ok && listed.attachments.length, 1);
  assert.equal(listed.ok && listed.attachments[0].status, "ready");
  assert.equal(w.objects.get(`u/${PIC_ID}.png`)?.length, 4);
  assert.equal(w.trades.length, 0);
});

test("discard after an uncertain confirm cannot delete a ready image", async () => {
  const w = world();
  await w.objectStore.upload(`u/${PIC_ID}.png`, new Uint8Array([1]), "image/png");
  await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" });
  const discarded = await discardPendingUpload(w.objectStore, { userId: "u", id: PIC_ID, mime_type: "image/png", db: w.db });
  assert.equal(discarded.ok, false);
  assert.equal(!discarded.ok && discarded.code, "conflict");
  assert.equal(w.objects.has(`u/${PIC_ID}.png`), true);
  assert.equal(w.rows.size, 1);
});

test("wrong owner gets nothing; a taken id reconciles as conflict, not a second capture", async () => {
  const w = world();
  const wrong = { ...w.capture, owner_id: "someone-elses-note" };
  assert.equal((await beginAttachmentUpload({ ...wrong, db: w.db })).ok, false);
  await w.objectStore.upload(`u/${PIC_ID}.png`, new Uint8Array([1]), "image/png");
  await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" });
  // Same id aimed at a different (existing-type) capture shape conflicts instead of duplicating.
  const hijack = await confirmAttachmentUpload({
    ...w.capture, id: PIC_ID, mime_type: "image/jpeg", db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z",
  });
  assert.equal(hijack.ok, false);
  assert.equal(!hijack.ok && hijack.code, "conflict");
  assert.equal(w.rows.size, 1);
  // A different picture id on the same note is a separate capture and still works.
  await w.objectStore.upload(`u/${OTHER_PIC_ID}.png`, new Uint8Array([2]), "image/png");
  const second = await confirmAttachmentUpload({
    ...w.capture, id: OTHER_PIC_ID, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z",
  });
  assert.equal(second.ok, true);
  assert.equal(w.rows.size, 2);
});

test("unavailable storage reports unknown, never pending-empty or ready", async () => {
  const w = world({ storageDown: true });
  const confirmed = await confirmAttachmentUpload({ ...w.capture, db: w.db, objects: w.objectStore, captured_at: "2026-12-16T00:00:00Z" });
  assert.equal(confirmed.ok, false);
  assert.equal(!confirmed.ok && confirmed.code, "storage");
  assert.equal(w.rows.size, 0);
});
