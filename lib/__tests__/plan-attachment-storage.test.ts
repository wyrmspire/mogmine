import test from "node:test";
import assert from "node:assert/strict";
import { attachmentPath, isOwnerPath, isSafeAttachmentId, validAttachmentInput } from "../agent/plan-attachment-storage.ts";

test("plan attachment paths are owner-prefixed and immutable", () => {
  assert.equal(attachmentPath("user-1", "0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e", "image/jpeg"), "user-1/0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e.jpg");
  assert.equal(isOwnerPath("user-1/att-1.jpg", "user-1"), true);
  assert.equal(isOwnerPath("user-2/att-1.jpg", "user-1"), false);
  assert.equal(isOwnerPath("user-1/../att-1.jpg", "user-1"), false);
});

test("attachment ids are UUIDs, so they match the table and cannot climb out of the owner's folder", () => {
  assert.equal(isSafeAttachmentId("0B9C1A52-3F1E-4C3A-9D2E-1F2A3B4C5D6E"), true);
  for (const bad of ["att_1-A", "../user-2/x", "a/b", "..", ".", "", "x".repeat(101), "a.b"]) {
    assert.equal(isSafeAttachmentId(bad), false, bad);
    assert.throws(() => attachmentPath("user-1", bad, "image/png"));
  }
});

test("storage input enforces image types and the 5 MB cap", () => {
  assert.equal(validAttachmentInput({ mimeType: "image/png", byteSize: 1 }), true);
  assert.equal(validAttachmentInput({ mimeType: "image/svg+xml", byteSize: 1 }), false);
  assert.equal(validAttachmentInput({ mimeType: "image/webp", byteSize: 5 * 1024 * 1024 + 1 }), false);
});
