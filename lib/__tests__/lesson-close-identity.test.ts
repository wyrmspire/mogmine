import test from "node:test";
import assert from "node:assert/strict";
import {
  describeClose,
  lessonCloseOnView,
  lessonSeparateComparison,
  lessonTestedClose,
  lessonViewBars,
} from "../lesson-close-identity.ts";
import { lessonPicture, lessonViewCandles } from "../teaching-chart.ts";
import { DEFAULT_DIALS } from "../teaching-lesson.ts";

const ct = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);

test("the tested close is the last 5m close before the decision, 10:05 CT", () => {
  const short = lessonTestedClose("short");
  assert.equal(short.timeframe, "5m");
  assert.equal(short.price, 5987.5);
  assert.equal(ct(short.closedAtMs), "10:05");
  // The long lesson is the mirror through 5992.
  assert.equal(lessonTestedClose("long").price, 2 * 5992 - 5987.5);
});

test("the 5m view shows the tested close", () => {
  const read = lessonCloseOnView("short", "5m");
  assert.ok(read.shown);
  assert.equal(read.shown?.closedAtMs, read.original.closedAtMs);
  assert.equal(read.note, "Tested close: 5m close 5987.50 at 10:05 CT.");
});

test("the 15m view cannot show the 10:05 close and says so, naming the original", () => {
  const read = lessonCloseOnView("short", "15m");
  assert.equal(read.shown, null);
  assert.match(read.note, /^Tested close: 5m close 5987\.50 at 10:05 CT\./);
  assert.match(read.note, /This 15m view cannot show it/);
  assert.match(read.note, /15m bar from 10:00 CT closes at 10:15 CT/);
  // No 15m bar completed by the decision ends at 10:05.
  const done = lessonViewBars("short", "15m").filter((b) => b.complete);
  assert.equal(done.length, 6);
  assert.equal(ct(done[done.length - 1].closeMs), "10:00");
  assert.ok(done.every((b) => b.closeMs !== read.original.closedAtMs));
});

test("the 1m view cannot show it either, because the lesson has only 5m bars", () => {
  const read = lessonCloseOnView("long", "1m");
  assert.equal(read.shown, null);
  assert.match(read.note, /only 5m bars/);
  assert.ok(read.note.includes(describeClose(read.original)));
});

test("judging the view's own close is a separate comparison and leaves the original unchanged", () => {
  const before = lessonTestedClose("short");
  const cmp = lessonSeparateComparison("short", "15m");
  assert.equal(cmp.kind, "separate_comparison");
  assert.deepEqual(cmp.original, before);
  assert.equal(cmp.viewClose?.timeframe, "15m");
  assert.equal(ct(cmp.viewClose!.closedAtMs), "10:00");
  // The 09:45-10:00 15m bar closes where the 09:55 5m bar closed.
  assert.equal(cmp.viewClose?.price, 5988);
  assert.match(cmp.note, /^Separate comparison: 15m close 5988\.00 at 10:00 CT\. The tested close stays 5m close 5987\.50 at 10:05 CT\.$/);
  assert.deepEqual(lessonTestedClose("short"), before);
  const one = lessonSeparateComparison("short", "1m");
  assert.equal(one.viewClose, null);
  assert.match(one.note, /this 1m view has no completed close/);
});

test("the default picture is unchanged and a 15m view draws only buckets completed by the decision", () => {
  const base = { side: "short" as const, anchorLetter: "A" as const, dials: DEFAULT_DIALS, revealed: false, width: 400, height: 640 };
  assert.equal(lessonPicture({ ...base, timeframe: "5m" }), lessonPicture(base));
  const fifteen = lessonViewCandles("short", false, "15m");
  assert.equal(fifteen.length, 6);
  assert.ok(fifteen.every((b) => b.time + 15 * 60_000 <= lessonTestedClose("short").closedAtMs));
  const svg = lessonPicture({ ...base, timeframe: "15m" });
  assert.notEqual(svg, lessonPicture(base));
  assert.match(svg, /Synthetic teaching specimen/);
  // After the reveal the later completed 15m buckets may be drawn.
  assert.ok(lessonViewCandles("short", true, "15m").length > fifteen.length);
});
