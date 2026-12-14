import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseChartDocument } from "../chart-svg/document.ts";
import { adrLevels, aggregate, buildCard, buildDeck, orderKind, parseAnswer, replayAnswer, startingGeometry } from "../scenario/drill.ts";
import type { DrillAnswer } from "../scenario/drill.ts";
import { cardDocument, cardPicture, revealDocument } from "../scenario/drill-chart.ts";
import { DrillDesk, drillEnabled, parseBars } from "../scenario/drill-server.ts";
import { buildRecap, describeBreaks, describeMove } from "../scenario/recap.ts";
import type { Candle } from "../trades.ts";

const MIN = 60_000;
const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 10 });
const T0 = Date.parse("2026-03-04T15:00:00Z");
const tape = (...rows: Array<[number, number, number, number]>) => rows.map((r, i) => bar(T0 + i * MIN, ...r));
const long = (entry: number, stop: number, target: number): DrillAnswer => ({ action: "long", entry, stop, target, note: "" });

/** Four made-up sessions (Mon to Thu) of 1m bars that wander enough to reach the levels. */
function week(): Candle[] {
  const out: Candle[] = [];
  let last = 6000;
  for (let d = 0; d < 4; d += 1) {
    const open = Date.parse("2026-03-01T23:00:00Z") + d * 86_400_000;
    for (let i = 0; i < 1380; i += 1) {
      const close = Math.round((6000 + 20 * Math.sin((i + d * 137) / 95) + 4 * Math.sin(i / 7)) * 4) / 4;
      out.push(bar(open + i * MIN, last, Math.max(last, close) + 0.5, Math.min(last, close) - 0.5, close));
      last = close;
    }
  }
  return out;
}

test("aggregate keeps a partial last bar partial", () => {
  const bars = aggregate(tape([10, 12, 9, 11], [11, 15, 11, 14], [14, 14, 8, 9], [9, 10, 9, 10], [10, 11, 10, 11], [11, 13, 11, 12]), 5);
  assert.deepEqual(bars.map((b) => [b.open, b.high, b.low, b.close]), [[10, 15, 8, 11], [11, 13, 11, 12]]);
});

test("replay: target, stop, gapped stop, same-minute tie, time exit and no fill", () => {
  const now = replayAnswer(long(100, 98, 103), tape([100, 101, 99, 101], [101, 103, 100, 102]), 100);
  assert.deepEqual([now.order, now.outcome, now.points, now.r], ["market", "target", 3, 1.5]);
  const stopped = replayAnswer(long(100, 98, 103), tape([100, 102, 100, 101], [101, 101, 97, 97]), 100);
  assert.deepEqual([stopped.outcome, stopped.points, stopped.best], ["stop", -2, 2]);
  const gap = replayAnswer(long(100, 98, 103), tape([100, 101, 100, 100], [96, 97, 95, 96]), 100);
  assert.deepEqual([gap.outcome, gap.exit, gap.points], ["stop", 96, -4]);
  const tie = replayAnswer(long(100, 98, 103), tape([100, 104, 97, 100]), 100);
  assert.deepEqual([tie.outcome, tie.points], ["cant-tell", null]);
  const time = replayAnswer(long(100, 98, 103), tape([100, 101, 99, 101], [101, 102, 100, 101.5]), 100);
  assert.deepEqual([time.outcome, time.points], ["time", 1.5]);
  const miss = replayAnswer(long(95, 93, 99), tape([100, 101, 99, 101]), 100);
  assert.deepEqual([miss.order, miss.outcome, miss.fill], ["limit", "no-fill", null]);
});

test("replay: shorts mirror longs, and resting orders fill at their price", () => {
  const short = replayAnswer({ action: "short", entry: 102, stop: 104, target: 99, note: "" }, tape([100, 101, 99.5, 101], [101, 102.5, 101, 102], [102, 102, 98, 99]), 100);
  assert.deepEqual([short.order, short.fill, short.outcome, short.points], ["limit", 102, "target", 3]);
  const breakout = replayAnswer(long(102, 100.5, 105), tape([100, 101, 99, 101], [101, 103, 101, 103], [103, 105, 102, 105]), 100);
  assert.deepEqual([breakout.order, breakout.fill, breakout.outcome], ["stop", 102, "target"]);
  // The fill minute also traded the far side: which came first is unknowable.
  assert.equal(replayAnswer(long(102, 100.5, 105), tape([101, 103, 100, 103]), 101).outcome, "cant-tell");
  assert.equal(replayAnswer(long(98, 97, 101), tape([100, 101, 97.5, 98]), 100).outcome, "cant-tell");
});

test("order kind follows where the entry sits", () => {
  assert.equal(orderKind({ side: "long", entry: 100 }, 100), "market");
  assert.equal(orderKind({ side: "short", entry: 101 }, 100), "limit");
  assert.equal(orderKind({ side: "short", entry: 99 }, 100), "stop");
});

test("answers: passing needs no prices, and a backwards trade is refused in plain words", () => {
  assert.ok(parseAnswer({ action: "no-trade" }).ok);
  assert.ok(parseAnswer({ action: "wait", note: "for the retest" }).ok);
  const bad = parseAnswer({ action: "long", entry: 100, stop: 101, target: 103 });
  assert.equal(!bad.ok && bad.error, "The stop has to be below your entry.");
  assert.ok(!parseAnswer({ action: "long", entry: 100.1, stop: 99, target: 103 }).ok);
  assert.ok(!parseAnswer({ action: "discuss" }).ok);
});

test("a card is identical whatever happens after its decision", () => {
  const bars = week();
  const deck = buildDeck(bars);
  assert.ok(deck.length >= 2, `deck has ${deck.length}`);
  for (const { id, at, levels } of deck) {
    const wild = bars.map((b) => (b.time < at ? b : { ...b, open: 1, high: 99999, low: 1, close: 1 }));
    const again = buildDeck(wild).find((d) => d.id === id);
    const card = buildCard(bars, id, at, levels);
    assert.deepEqual(again && buildCard(wild, id, again.at, again.levels), card);
    for (const l of levels) assert.ok(l.knownAt <= at);
    assert.ok(card.bars5.at(-1)!.time + 5 * MIN <= at);
  }
});

test("both chart documents pass the renderer's own validator, and there is room to place the trade", () => {
  const bars = week();
  for (const { id, at, levels } of buildDeck(bars)) {
    const card = buildCard(bars, id, at, levels);
    for (const width of [366, 836]) {
      for (const tf of ["5m", "15m"] as const) {
        const parsed = parseChartDocument(cardDocument(card, tf, width, 300).doc);
        assert.ok(parsed.ok, parsed.ok ? "" : parsed.error);
      }
      const g = startingGeometry("long", card);
      const pic = cardPicture(card, "5m", width, 360, [g.entry, g.stop, g.target]);
      assert.ok(pic.low < g.stop && pic.high > g.target);
      assert.ok(pic.plot.right - pic.plot.lastBarX > 40);
      const answer: DrillAnswer = { action: "long", entry: g.entry, stop: g.stop, target: g.target, note: "" };
      const hidden = bars.filter((b) => b.time >= at && b.time < at + 120 * MIN);
      const shown = parseChartDocument(revealDocument(card, replayAnswer(answer, hidden, card.lastPrice), aggregate(hidden, 5), width, 300).doc);
      assert.ok(shown.ok, shown.ok ? "" : shown.error);
    }
  }
});

test("desk: no reveal before a saved answer, retries are safe, answers are final and survive a restart", () => {
  const file = join(mkdtempSync(join(tmpdir(), "drill-")), "answers.jsonl");
  const bars = week();
  const desk = new DrillDesk(bars, file);
  const { card, progress } = desk.next();
  assert.ok(card && progress.answered === 0);
  assert.ok(!desk.reveal(card.id).ok);
  assert.ok(!desk.answer(card.id, "r1", { action: "long" }).ok);
  assert.ok(!existsSync(file), "a refused answer writes nothing");
  assert.deepEqual(desk.answer(card.id, "r1", { action: "no-trade", note: "chop" }), { ok: true, value: { replayed: false } });
  assert.deepEqual(desk.answer(card.id, "r1", { action: "no-trade", note: "chop" }), { ok: true, value: { replayed: true } });
  assert.ok(!desk.answer(card.id, "r2", { action: "wait" }).ok, "can't change it after");
  assert.equal(readFileSync(file, "utf8").trim().split("\n").length, 1);
  appendFileSync(file, '{"scenarioId":"cut sho');
  const later = new DrillDesk(bars, file);
  const shown = later.reveal(card.id);
  assert.ok(shown.ok && shown.value.answer.note === "chop" && shown.value.hour);
  const second = later.next();
  assert.ok(second.card && second.card.id !== card.id && second.progress.answered === 1);
  assert.ok(later.answer(second.card.id, "r3", { action: "wait" }).ok);
  assert.ok(new DrillDesk(bars, file).reveal(second.card.id).ok, "a cut-short line does not swallow the next one");
});

test("desk: a correction travels beside the original, never replaces it, and retries replay", () => {
  const file = join(mkdtempSync(join(tmpdir(), "drill-")), "answers.jsonl");
  const desk = new DrillDesk(week(), file);
  const { card } = desk.next();
  assert.ok(card);
  assert.ok(!desk.correct(card.id, "c0", { action: "wait" }).ok, "no correction before a first answer");
  assert.ok(desk.answer(card.id, "r1", { action: "no-trade", note: "chop" }).ok);
  assert.deepEqual(desk.correct(card.id, "c1", { action: "wait", note: "should have waited for the retest" }),
    { ok: true, value: { replayed: false, revision: 2, correctsRevision: 1 } });
  assert.deepEqual(desk.correct(card.id, "c1", { action: "wait", note: "should have waited for the retest" }),
    { ok: true, value: { replayed: true, revision: 2, correctsRevision: 1 } }, "retry replays, does not correct the correction");
  assert.ok(!desk.correct(card.id, "c1", { action: "no-trade" }).ok, "same request id, different content conflicts");
  assert.deepEqual(desk.correct(card.id, "c2", { action: "no-trade", note: "no — pass was right" }),
    { ok: true, value: { replayed: false, revision: 3, correctsRevision: 2 } });
  const shown = new DrillDesk(week(), file).reveal(card.id);
  assert.ok(shown.ok);
  assert.equal(shown.value.answer.note, "chop", "original answer untouched");
  assert.deepEqual(shown.value.corrections.map((c) => c.note),
    ["should have waited for the retest", "no — pass was right"]);
  const after = desk.next();
  assert.ok(after.card && after.card.id !== card.id && after.progress.answered === 1, "corrections do not reopen the card");
});

test("the drill is off unless a local bar file is named, and never on Vercel; held-back bars are dropped", () => {
  assert.equal(drillEnabled({}), false);
  assert.equal(drillEnabled({ MOGMINE_SCENARIO_BARS: "x" }), true);
  assert.equal(drillEnabled({ MOGMINE_SCENARIO_BARS: "x", VERCEL: "1" }), false);
  const held = Date.parse("2026-08-31T14:00:00Z");
  assert.equal(parseBars(JSON.stringify([[T0, 1, 1, 1, 1, 1], [held, 1, 1, 1, 1, 1]])).length, 1);
});

test("ADR is the 14-session average range split around the open, and absent without 14 sessions", () => {
  const bars: Candle[] = [];
  const dates: string[] = [];
  for (let d = 0; bars.length < 15 * 1380; d += 1) {
    const day = new Date(Date.parse("2026-03-10T00:00:00Z") + d * 86_400_000); // all inside daylight time
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    dates.push(day.toISOString().slice(0, 10));
    const open = day.getTime() - 2 * 3_600_000; // 6 PM New York the evening before
    for (let i = 0; i < 1380; i += 1) bars.push(bar(open + i * MIN, 6000, 6030, 5990, 6000));
  }
  const date = dates.pop()!;
  assert.deepEqual(adrLevels(bars, date, dates).map((l) => [l.key, l.price]), [["ADR High", 6020], ["ADR Low", 5980]]);
  assert.deepEqual(adrLevels(bars, date, dates.slice(1)), []);
});

test("recap wording: ran, chopped, broke and held, poked and came back", () => {
  assert.equal(describeMove({ open: 100, high: 141, low: 99, close: 140 }), "ran up 40, closed near the high");
  assert.equal(describeMove({ open: 100, high: 120, low: 80, close: 98 }), "chopped in a 40-point range, closed mid-range");
  assert.equal(describeMove({ open: 100, high: 110, low: 70, close: 85 }), "down 15 in a 40-point range, closed mid-range");
  assert.equal(describeBreaks({ high: 111, low: 95, close: 105 }, { high: 110, low: 90 }, "Monday"), "poked above Monday's high and came back");
  assert.equal(describeBreaks({ high: 109, low: 85, close: 88 }, { high: 110, low: 90 }, "Monday"), "broke Monday's low and held below");
  assert.equal(describeBreaks({ high: 109, low: 95, close: 100 }, { high: 110, low: 90 }, "Monday"), "stayed inside Monday's range");
});

test("recap covers the last day, overnight and the week, and drops comparisons across a contract jump", () => {
  const bars = week(); // Mon Mar 2 to Thu Mar 5
  const at = Date.parse("2026-03-04T15:30:00Z"); // Wednesday 9:30 CT
  const seen = bars.filter((b) => b.time < at);
  assert.deepEqual(buildRecap(seen, 40).map((l) => l.label), ["Tuesday", "Overnight", "This week"]);
  const wednesday = Date.parse("2026-03-03T23:00:00Z");
  const jumped = seen.map((b) => (b.time < wednesday ? b : { ...b, open: b.open + 100, high: b.high + 100, low: b.low + 100, close: b.close + 100 }));
  assert.ok(!buildRecap(jumped, 40).some((l) => l.label === "Overnight"));
});

test("the fooling or running read is optional, kept when given, and checked", () => {
  const kept = parseAnswer({ action: "wait", read: "fooling" });
  assert.ok(kept.ok && kept.value.read === "fooling");
  const blank = parseAnswer({ action: "wait", read: undefined });
  assert.ok(blank.ok && !("read" in blank.value));
  assert.ok(!parseAnswer({ action: "wait", read: "maybe" }).ok);
});
