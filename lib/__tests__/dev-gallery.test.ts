import test from "node:test";
import assert from "node:assert";
import fs from "fs";
import path from "path";

test("Dev Component Gallery source assertions and invariants", async () => {
  const pagePath = path.join(process.cwd(), "app/dev/components/page.tsx");
  const galleryPath = path.join(process.cwd(), "components/DevGallery.tsx");

  assert.strictEqual(fs.existsSync(pagePath), true, "app/dev/components/page.tsx must exist");
  assert.strictEqual(fs.existsSync(galleryPath), true, "components/DevGallery.tsx must exist");

  const pageContent = fs.readFileSync(pagePath, "utf8");
  const galleryContent = fs.readFileSync(galleryPath, "utf8");

  // Gating check
  assert.ok(pageContent.includes("NEXT_PUBLIC_DEV_TOOLS"), "Page must check NEXT_PUBLIC_DEV_TOOLS");

  // No store/API imports check in DevGallery
  assert.strictEqual(galleryContent.includes("useJournal"), false, "DevGallery must never import useJournal store");
  assert.strictEqual(galleryContent.includes("useAccounts"), false, "DevGallery must never import accounts store");
  assert.strictEqual(galleryContent.includes("supabase"), false, "DevGallery must never import supabase");

  // Check section IDs exist
  const requiredIds = [
    "named-screen-states",
    "workspace-switchers",
    "agent-activity-banners",
    "playbook-evidence-strips",
    "write-account-banners",
    "account-classification-badges",
    "color-tokens",
  ];

  for (const id of requiredIds) {
    assert.ok(galleryContent.includes(`id="${id}"`), `Gallery must include section id="${id}"`);
  }
});
