import test from "node:test";
import assert from "node:assert/strict";
import { attachmentPath, isOwnerPath, isSafeAttachmentId, validAttachmentInput } from "../agent/plan-attachment-storage.ts";

test("plan attachment paths are owner-prefixed and immutable", () => {
  assert.equal(attachmentPath("user-1", "att-1", "image/jpeg"), "user-1/att-1.jpg");
  assert.equal(isOwnerPath("user-1/att-1.jpg", "user-1"), true);
  assert.equal(isOwnerPath("user-2/att-1.jpg", "user-1"), false);
  assert.equal(isOwnerPath("user-1/../att-1.jpg", "user-1"), false);
});

test("attachment ids cannot climb out of the owner's folder", () => {
  assert.equal(isSafeAttachmentId("att_1-A"), true);
  for (const bad of ["../user-2/x", "a/b", "..", ".", "", "x".repeat(101), "a.b"]) {
    assert.equal(isSafeAttachmentId(bad), false, bad);
    assert.throws(() => attachmentPath("user-1", bad, "image/png"));
  }
});

test("storage input enforces image types and the 5 MB cap", () => {
  assert.equal(validAttachmentInput({ mimeType: "image/png", byteSize: 1 }), true);
  assert.equal(validAttachmentInput({ mimeType: "image/svg+xml", byteSize: 1 }), false);
  assert.equal(validAttachmentInput({ mimeType: "image/webp", byteSize: 5 * 1024 * 1024 + 1 }), false);
});
