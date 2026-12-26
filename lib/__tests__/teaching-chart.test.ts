import test from "node:test";
import assert from "node:assert/strict";
import { lessonBars, lessonPicture } from "../teaching-chart.ts";
import { DEFAULT_DIALS } from "../teaching-lesson.ts";

const base = { side: "short" as const, anchorLetter: "A" as const, dials: DEFAULT_DIALS, width: 400, height: 640 };

test("the lesson chart is drawn by the shared renderer with its standard layers", () => {
  const svg = lessonPicture({ ...base, revealed: false });
  assert.match(svg, /<svg/);
  assert.match(svg, /Synthetic teaching specimen/);
  assert.match(svg, /First obstacle/);
  assert.match(svg, /A stop anchor/);
  // VWAP comes from the shared indicator layers, not a hand-drawn line.
  assert.match(svg, /vwap/i);
});

test("the future stays hidden until the reveal", () => {
  const hidden = lessonBars("short", false);
  const shown = lessonBars("short", true);
  assert.equal(hidden.length, 19);
  assert.equal(shown.length, 24);
  assert.ok(shown.slice(19).every((b) => b.volume === 0), "future volume is never invented");
  const hiddenSvg = lessonPicture({ ...base, revealed: false });
  const shownSvg = lessonPicture({ ...base, revealed: true });
  assert.notEqual(hiddenSvg, shownSvg);
});

test("the long lesson mirrors the short one through the same picture", () => {
  const svg = lessonPicture({ ...base, side: "long", revealed: false });
  assert.match(svg, /PDL/);
});

test("a blind picture carries nothing that names the setup, its side or its plan", () => {
  const open = lessonPicture({ ...base, revealed: false });
  const blind = lessonPicture({ ...base, revealed: false, blind: true });
  const tells = /First obstacle|stop anchor|short|sweep|reclaim|entry|target|6002\.50|5967\.50|5976\.00/i;
  assert.match(open, tells);
  assert.doesNotMatch(blind, tells);
  assert.match(blind, /PDH/);
  assert.match(blind, /vwap/i);
});
