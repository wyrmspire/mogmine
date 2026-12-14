import test from "node:test";
import assert from "node:assert/strict";
import { TEACHING_BLOCK_TYPES, type TeachingArtifact } from "../teaching/schema.ts";
import { ROOM_BLOCK_GALLERY } from "../teaching/gallery.ts";
import { validateTeachingArtifact } from "../teaching/validate.ts";
import {
  heroDensityForBlockCount,
  verifyPaletteContrast,
} from "../teaching/tokens.ts";

function cloneGallery(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(ROOM_BLOCK_GALLERY)) as Record<string, unknown>;
}

test("CI Gallery Coverage Gate: every block type in TEACHING_BLOCK_TYPES is present", () => {
  const presentTypes = new Set(ROOM_BLOCK_GALLERY.blocks.map((b) => b.type));
  for (const blockType of TEACHING_BLOCK_TYPES) {
    assert.ok(
      presentTypes.has(blockType),
      `Missing gallery specimen for block type "${blockType}"`
    );
  }
});

test("ROOM_BLOCK_GALLERY passes validateTeachingArtifact", () => {
  const result = validateTeachingArtifact(ROOM_BLOCK_GALLERY);
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
});

test("verifyPaletteContrast passes >= 4.5:1 WCAG AA for all semantic tones", () => {
  const contrast = verifyPaletteContrast(4.5);
  assert.equal(contrast.ok, true, `Failing tones: ${contrast.failingTones.join(", ")}`);
  assert.equal(contrast.failingTones.length, 0);
});

test("heroDensityForBlockCount maps block counts to micro, short, full", () => {
  assert.equal(heroDensityForBlockCount(0), "micro");
  assert.equal(heroDensityForBlockCount(2), "micro");
  assert.equal(heroDensityForBlockCount(3), "short");
  assert.equal(heroDensityForBlockCount(5), "short");
  assert.equal(heroDensityForBlockCount(6), "full");
  assert.equal(heroDensityForBlockCount(14), "full");
});

test("fail-closed: malformed exercise option reports $.blocks[...].options[...] path", () => {
  const bad = cloneGallery();
  const blocks = bad.blocks as Array<Record<string, unknown>>;
  const exIdx = blocks.findIndex((b) => b.type === "exercise");
  assert.ok(exIdx >= 0);
  const options = blocks[exIdx].options as Array<Record<string, unknown>>;
  options[0] = { id: "", label: "Broken option" };

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.errors.some((e) => e.path.startsWith(`$.blocks[${exIdx}].options[0]`)),
      `Expected path starting with $.blocks[${exIdx}].options[0], got: ${JSON.stringify(result.errors)}`
    );
  }
});

test("fail-closed: raw hex tone (#ff0000) is rejected", () => {
  const bad = cloneGallery();
  const blocks = bad.blocks as Array<Record<string, unknown>>;
  blocks[0].tone = "#ff0000";

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.errors.some((e) => e.code === "INVALID_TONE"));
  }
});

test("fail-closed: <script> injection is rejected", () => {
  const bad = cloneGallery();
  const blocks = bad.blocks as Array<Record<string, unknown>>;
  blocks[1].body = "Normal text <script>alert(1)</script>";

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.errors.some((e) => e.code === "UNSAFE_HTML_OR_SCRIPT"));
  }
});

test("fail-closed: reveal.requiresCommitFrom referencing later or missing fill-in is rejected", () => {
  const badMissing = cloneGallery();
  const blocksMissing = badMissing.blocks as Array<Record<string, unknown>>;
  const revealIdx = blocksMissing.findIndex((b) => b.type === "reveal");
  assert.ok(revealIdx >= 0);
  blocksMissing[revealIdx].requiresCommitFrom = "nonexistent-fill-in";

  const resMissing = validateTeachingArtifact(badMissing as unknown as TeachingArtifact);
  assert.equal(resMissing.ok, false);

  const badLater = cloneGallery();
  const blocksLater = badLater.blocks as Array<Record<string, unknown>>;
  const fillIdx = blocksLater.findIndex((b) => b.type === "fill-in");
  const revIdx = blocksLater.findIndex((b) => b.type === "reveal");
  assert.ok(fillIdx >= 0 && revIdx >= 0 && fillIdx < revIdx);
  // Swap fill-in and reveal so fill-in appears after reveal
  [blocksLater[fillIdx], blocksLater[revIdx]] = [blocksLater[revIdx], blocksLater[fillIdx]];

  const resLater = validateTeachingArtifact(badLater as unknown as TeachingArtifact);
  assert.equal(resLater.ok, false);
});

test("fail-closed: decision_time easel figure with outcomeHidden: false is rejected", () => {
  const bad = cloneGallery();
  const blocks = bad.blocks as Array<Record<string, unknown>>;
  const figIdx = blocks.findIndex((b) => b.type === "annotated-figure");
  assert.ok(figIdx >= 0);
  blocks[figIdx].pictureClass = "decision_time";
  blocks[figIdx].outcomeHidden = false;

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
});

test("fail-closed: visibility: 'public' is rejected", () => {
  const bad = cloneGallery();
  bad.visibility = "public";

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
});

test("fail-closed: grade 'HOLDS' without receiptRef is rejected", () => {
  const bad = cloneGallery();
  bad.grade = "HOLDS";
  delete bad.receiptRef;

  const result = validateTeachingArtifact(bad as unknown as TeachingArtifact);
  assert.equal(result.ok, false);
});
