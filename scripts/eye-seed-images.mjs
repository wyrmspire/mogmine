#!/usr/bin/env node
// EYE v1.1 seed pictures (docs/47): upload the four specimen PNGs behind the
// two picture_verdict seed items through the docs/35 attachment pipeline
// (owner_type "eye_items"), under the fixed attachment ids the seed SQL in
// supabase/seeds/eye-seed.sql points at. Run AFTER the v1.1 code is deployed
// (production refuses owner_type eye_items until then), then re-run the
// seed SQL so the artifacts gain their `images`.
//
// Usage:
//   MOGMINE_API_BASE=https://<the deployed app> \
//   MOGMINE_AGENT_TOKEN=<agent key with write scope> \
//   SUPABASE_URL=https://<project>.supabase.co \
//   node scripts/eye-seed-images.mjs <directory holding the MogMech waves PNGs>
//
// Idempotent: a retry of an already-confirmed upload reports ready and the
// confirm step returns the same receipt, so re-running is safe.
import { readFile } from "node:fs/promises";
import path from "node:path";

const IMAGES = [
  { item: "w54-floored-stops", id: "e5400001-0000-4000-8000-000000000001", file: "W54-stop-picture-2026-02-02-long.png", label: "2026-02-02 long — floored stop 19.50 pt" },
  { item: "w54-floored-stops", id: "e5400002-0000-4000-8000-000000000002", file: "W54-stop-picture-2026-05-01-short.png", label: "2026-05-01 short — floored stop 27.50 pt" },
  { item: "w54-floored-stops", id: "e5400003-0000-4000-8000-000000000003", file: "W54-stop-picture-2026-07-20-long.png", label: "2026-07-20 long — floored stop 17.50 pt" },
  { item: "w55-route-picture-fix", id: "e5500001-0000-4000-8000-000000000001", file: "W53-route-picture-2026-04-08-long-clear.png", label: "2026-04-08 long — corrected route picture, destination +6.25 pt" },
];

const base = process.env.MOGMINE_API_BASE;
const token = process.env.MOGMINE_AGENT_TOKEN;
const supabaseUrl = process.env.SUPABASE_URL;
const dir = process.argv[2];
if (!base || !token || !supabaseUrl || !dir) {
  console.error("Set MOGMINE_API_BASE, MOGMINE_AGENT_TOKEN and SUPABASE_URL, and pass the PNG directory.");
  process.exit(2);
}

async function agentPost(route, body) {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    throw new Error(`${route} failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json.data;
}

for (const image of IMAGES) {
  const bytes = await readFile(path.join(dir, image.file));
  const captured_at = new Date().toISOString();
  const common = {
    owner_type: "eye_items", owner_id: image.item, id: image.id,
    mime_type: "image/png", byte_size: bytes.length, captured_at,
  };
  const begun = await agentPost("/api/v1/attachments/upload", common);
  if (begun.status !== "ready") {
    const put = await fetch(
      `${supabaseUrl}/storage/v1/object/upload/sign/${begun.bucket}/${begun.path}?token=${encodeURIComponent(begun.token)}`,
      { method: "PUT", headers: { "content-type": "image/png", "x-upsert": "false" }, body: bytes },
    );
    if (!put.ok) throw new Error(`signed upload for ${image.file} failed (${put.status}): ${await put.text()}`);
  }
  const confirmed = await agentPost("/api/v1/attachments/confirm", { ...common, label: image.label });
  console.log(`${image.file} -> item ${image.item}, attachment ${confirmed.attachment_id} (${confirmed.status})`);
}
console.log("All four seed pictures uploaded. Now re-run supabase/seeds/eye-seed.sql so the artifacts point at them.");
