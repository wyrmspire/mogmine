import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBackup, missingAttachmentObjects, parseBackupFile, sanitizeAttachmentBackup,
  type AttachmentBackupMeta,
} from "../journal-backup.ts";

// W14 lane A — backup truth for attachments (docs/35 §4): metadata is covered, image objects are not,
// and reading a backup back reports the missing objects instead of implying they were restored.

const ID = "0b9c1a52-3f1e-4c3a-9d2e-1f2a3b4c5d6e";
const ID2 = "1c2b3a49-5e6f-4a5b-8c7d-2e3f4a5b6c7d";

const meta = (over: Partial<AttachmentBackupMeta> = {}): AttachmentBackupMeta => ({
  id: ID, owner_type: "plans", owner_id: "plan-1", kind: "chart_screenshot",
  storage_path: `u/${ID}.png`, mime_type: "image/png", byte_size: 1234, label: "Morning chart",
  timeframe: null, captured_at: "2026-12-01T10:00:00.000Z", ...over,
});

test("sanitizeAttachmentBackup keeps valid rows and drops unusable ones", () => {
  const out = sanitizeAttachmentBackup([
    meta(),
    meta({ id: ID2, owner_type: "journal_entries", kind: "chart_render", mime_type: "image/svg+xml", manifest: { v: 1 } }),
    { ...meta(), id: "not-a-uuid" },
    { ...meta(), owner_type: "trades" },
    { ...meta(), byte_size: -1 },
    "junk",
  ]);
  assert.equal(out?.length, 2);
  assert.equal(out?.[1].manifest !== undefined, true);
  assert.equal(sanitizeAttachmentBackup(undefined), undefined);
  assert.equal(sanitizeAttachmentBackup("nope"), undefined);
});

test("missingAttachmentObjects covers row objects, cloud plan attachments and entry attachment ids — not device-only files", () => {
  const plan = { attachments: [
    { id: "cloud-1", storage_path: "u/cloud-1.png" },
    { id: "device-1", local_data_url: "data:image/png;base64,AAA" },
    { id: "both-1", storage_path: "u/both-1.png", local_data_url: "data:image/png;base64,AAA" },
  ] } as never;
  const entry = { attachment_ids: [ID2, ID] } as never;
  const missing = missingAttachmentObjects({ attachments: [meta()], plans: [plan], journal_entries: [entry] });
  assert.deepEqual(new Set(missing), new Set([ID, "cloud-1", ID2]));
});

test("buildBackup carries attachment metadata and states plainly that objects are not included", () => {
  const backup = buildBackup([], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [meta()]);
  assert.equal(backup.includesAttachmentObjects, false);
  assert.deepEqual(backup.attachments, [meta()]);
  const bare = buildBackup([]);
  assert.equal("attachments" in bare, false);
});

test("parseBackupFile reports missing_objects for attachment metadata in the file", () => {
  const file = JSON.stringify({
    app: "mogmine", version: 1, exportedAt: "2026-12-02T00:00:00.000Z", includesCandles: false, includesAttachmentObjects: false,
    trades: [{ id: "t1", symbol: "MES", direction: "LONG", status: "open", entry_time: "2026-12-01T15:00:00.000Z", exit_time: null, exit_price: null, entry_price: 6000 }],
    attachments: [meta(), { ...meta(), id: "junk" }],
  });
  const parsed = parseBackupFile(file);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.attachments?.length, 1);
  assert.deepEqual(parsed.missing_objects, [ID]);
});

test("a backup with no stored attachments reports no missing objects", () => {
  const file = JSON.stringify({
    app: "mogmine", version: 1, exportedAt: "2026-12-02T00:00:00.000Z", includesCandles: false,
    trades: [{ id: "t1", symbol: "MES", direction: "LONG", status: "open", entry_time: "2026-12-01T15:00:00.000Z", exit_time: null, exit_price: null, entry_price: 6000 }],
  });
  const parsed = parseBackupFile(file);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.missing_objects, undefined);
  assert.equal(parsed.attachments, undefined);
});
