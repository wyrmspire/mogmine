import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { blindToDrillCard } from "../scenario/blind-card.ts";
import { cardPicture } from "../scenario/drill-chart.ts";

const fixture = JSON.parse(readFileSync(
  new URL("../scenario/fixtures/mech-runner-export.json", import.meta.url), "utf8"));
const blind = () => JSON.parse(JSON.stringify(fixture.blind));

test("the MogMech runner export opens as a drill card, proposal stripped", () => {
  const card = blindToDrillCard("scn-1", blind());
  assert.ok(card);
  assert.equal(card.decisionAt, fixture.blind.decision_known_at_ms);
  assert.equal(card.lastPrice, fixture.blind.reference_close);
  assert.deepEqual(card.levels.map((l) => [l.key, l.price]), [["PDH", 100]]);
  // Nothing of the agent's read rides along: no side, sentence or geometry.
  assert.deepEqual(Object.keys(card).sort(),
    ["bars15", "bars5", "decisionAt", "forming15", "id", "lastPrice", "levels", "recap", "typicalRange"]);
  const picture = cardPicture(card, "5m", 720, 320, []);
  assert.match(picture.svg, /MES/);
  assert.match(picture.svg, /5m/);
});

test("outcome keys, future bars and malformed bars fail closed", () => {
  const leaked = blind(); leaked.chosen_option.outcome = "target";
  assert.equal(blindToDrillCard("x", leaked), null);
  const future = blind();
  future.visible_bars.push({ ...future.visible_bars[1], epoch_ms: future.decision_known_at_ms });
  assert.equal(blindToDrillCard("x", future), null);
  const coarse = blind(); coarse.visible_bars[0].timeframe_minutes = 15;
  assert.equal(blindToDrillCard("x", coarse), null);
  const badRef = blind(); badRef.reference_close = 1;
  assert.equal(blindToDrillCard("x", badRef), null);
  assert.equal(blindToDrillCard("x", null), null);
  assert.equal(blindToDrillCard("", blind()), null);
});

test("1m visible bars aggregate to the 5m/15m pair", () => {
  const start = fixture.blind.decision_known_at_ms - 30 * 60_000;
  const bars = Array.from({ length: 30 }, (_, i) => ({
    epoch_ms: start + i * 60_000, timeframe_minutes: 1,
    open: 100 + i * 0.25, high: 100.5 + i * 0.25, low: 99.75 + i * 0.25,
    close: 100.25 + i * 0.25, volume: 10,
  }));
  const card = blindToDrillCard("x", {
    decision_known_at_ms: fixture.blind.decision_known_at_ms,
    reference_close: bars[29].close, visible_bars: bars,
  });
  assert.ok(card);
  assert.equal(card.bars5.length, 6);
  assert.ok(card.bars15.length >= 2); // 30m spans 2-3 clock-aligned 15m buckets
  assert.equal(card.bars15[card.bars15.length - 1].close, bars[29].close);
  assert.deepEqual(card.levels, []);
});
