import test from "node:test";
import assert from "node:assert/strict";
import {
  attachmentDisplayUrl, attachmentsForDisplay, buildAttachmentPath, planAttachmentsToPersist, practiceCutoffError,
  uploadPlanAttachment, validateAttachmentFile,
  type AttachmentBackend,
} from "../plan-attachments-client.ts";
import { sanitizePlanAttachment } from "../plan-attachments.ts";

const ID = "0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e";
const file = (over: Partial<{ name: string; type: string; size: number }> = {}) =>
  ({ name: "chart.png", type: "image/png", size: 100, ...over }) as unknown as Blob & { name: string; type: string; size: number };

function fake(opts: { uploadFails?: boolean; rowFails?: boolean } = {}) {
  const calls: string[] = [];
  const backend: AttachmentBackend = {
    userId: "user-1",
    upload: async (path) => { calls.push(`upload:${path}`); return { error: opts.uploadFails ? { message: "boom" } : null }; },
    insertRow: async (row) => { calls.push(`row:${row.id}:${row.kind}:${row.plan_id}`); return { error: opts.rowFails ? { message: "denied" } : null }; },
    signedUrl: async (path, ttl) => ({ url: `https://signed/${path}?ttl=${ttl}`, error: null }),
  };
  return { backend, calls };
}

test("path is user/uuid.ext and validation covers type and size", () => {
  assert.equal(buildAttachmentPath("u", ID, "image/webp"), `u/${ID}.webp`);
  assert.equal(buildAttachmentPath("u", ID, "image/jpeg"), `u/${ID}.jpg`);
  assert.equal(validateAttachmentFile({ type: "image/gif", size: 1 }) !== null, true);
  assert.equal(validateAttachmentFile({ type: "image/png", size: 5 * 1024 * 1024 + 1 }) !== null, true);
  assert.equal(validateAttachmentFile({ type: "image/png", size: 5 * 1024 * 1024 }), null);
});

test("success returns metadata only, after upload then row", async () => {
  const { backend, calls } = fake();
  const r = await uploadPlanAttachment(backend, { planId: "plan-1", file: file(), capturedAt: "2026-12-01T10:00:00.000Z", newId: () => ID });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [`upload:user-1/${ID}.png`, `row:${ID}:chart_screenshot:plan-1`]);
  if (r.ok) {
    assert.equal(r.attachment.storage_path, `user-1/${ID}.png`);
    assert.equal("local_data_url" in r.attachment, false);
    assert.ok(sanitizePlanAttachment(r.attachment));
  }
});

test("no attachment is returned (so none can be referenced) when upload or metadata fails", async () => {
  const a = fake({ uploadFails: true });
  const ra = await uploadPlanAttachment(a.backend, { planId: "p", file: file(), capturedAt: "2026-12-01T10:00:00.000Z", newId: () => ID });
  assert.equal(ra.ok, false);
  assert.equal(a.calls.some((c) => c.startsWith("row:")), false);
  const b = fake({ rowFails: true });
  const rb = await uploadPlanAttachment(b.backend, { planId: "p", file: file(), capturedAt: "2026-12-01T10:00:00.000Z", newId: () => ID });
  assert.equal(rb.ok, false);
  assert.equal(!rb.ok && rb.reason, "metadata");
});

test("invalid files never touch storage", async () => {
  const { backend, calls } = fake();
  const r = await uploadPlanAttachment(backend, { planId: "p", file: file({ type: "image/gif" }), capturedAt: "2026-12-01T10:00:00.000Z" });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 0);
});

test("practice cutoff refuses a capture after the cursor", async () => {
  const cursor = "2026-12-01T15:00:00.000Z";
  assert.ok(practiceCutoffError("2026-12-01T15:00:01.000Z", cursor));
  assert.equal(practiceCutoffError("2026-12-01T15:00:00.000Z", cursor), null);
  assert.equal(practiceCutoffError("2030-01-01T00:00:00.000Z", null), null);
  const { backend, calls } = fake();
  const r = await uploadPlanAttachment(backend, { planId: "p", file: file(), capturedAt: "2026-12-01T16:00:00.000Z", cutoffIso: cursor });
  assert.equal(!r.ok && r.reason, "cutoff");
  assert.equal(calls.length, 0);
});

test("a failed metadata row removes the just-uploaded object (no orphan left behind)", async () => {
  const calls: string[] = [];
  const backend: AttachmentBackend = {
    userId: "user-1",
    upload: async (path) => { calls.push(`upload:${path}`); return { error: null }; },
    insertRow: async () => { calls.push("row"); return { error: { message: "denied" } }; },
    signedUrl: async () => ({ url: null, error: null }),
    removeObject: async (path) => { calls.push(`remove:${path}`); return { error: null }; },
  };
  const r = await uploadPlanAttachment(backend, { planId: "p", file: file(), capturedAt: "2026-12-01T10:00:00.000Z", newId: () => ID });
  assert.equal(r.ok, false);
  assert.deepEqual(calls, [`upload:user-1/${ID}.png`, "row", `remove:user-1/${ID}.png`]);
});

test("canonical read: stored rows win; the legacy list is only the no-rows fallback", () => {
  const rows = [{ id: "row-1" }];
  const legacy = [{ id: "legacy-1" }];
  assert.deepEqual(attachmentsForDisplay(rows, legacy), rows);
  assert.deepEqual(attachmentsForDisplay([], legacy), legacy);
  assert.deepEqual(attachmentsForDisplay([], []), []);
});

test("only device-only attachments are still written to a plan record; row-backed ones are not", () => {
  const stored = { id: ID, kind: "chart_screenshot", label: "Cloud", mime_type: "image/png", byte_size: 3, storage_path: `u/${ID}.png`, captured_at: "2026-12-01T10:00:00.000Z" } as const;
  const deviceOnly = { id: "att-1", kind: "chart_screenshot", label: "Device", mime_type: "image/png", byte_size: 3, local_data_url: "data:image/png;base64,AAA", captured_at: "2026-12-01T10:00:00.000Z" } as const;
  assert.deepEqual(planAttachmentsToPersist([stored, deviceOnly]), [deviceOnly]);
  assert.deepEqual(planAttachmentsToPersist([stored]), []);
});

test("display: legacy base64 reads as is, stored files use signed URLs", async () => {
  const { backend } = fake();
  const legacy = { local_data_url: "data:image/png;base64,AAA", storage_path: null };
  assert.equal(await attachmentDisplayUrl(null, legacy), legacy.local_data_url);
  assert.equal(await attachmentDisplayUrl(backend, legacy), legacy.local_data_url);
  assert.equal(await attachmentDisplayUrl(backend, { storage_path: "u/a.png" }), "https://signed/u/a.png?ttl=300");
  assert.equal(await attachmentDisplayUrl(null, { storage_path: "u/a.png" }), null);
  assert.ok(sanitizePlanAttachment({ id: "att-1", mime_type: "image/png", byte_size: 3, local_data_url: legacy.local_data_url, captured_at: "2026-12-01T10:00:00.000Z" }));
});
