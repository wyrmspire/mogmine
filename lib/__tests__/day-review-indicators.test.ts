import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

test("ReviewChart wires levels, VWAP + bands, 200 EMA, and volume only when showIndicators && !sealed", () => {
  const src = read("components/ReviewChart.tsx");
  assert.match(src, /const indicatorsOn = showIndicators && !sealed;/);
  assert.match(src, /useTradeLevels\(trade, levelsOn, vwapAnchor !== "off", emaTf\)/);
  assert.match(src, /levels=\{levelsOn \? levels\.lines : undefined\}/);
  assert.match(src, /vwap=\{indicatorsOn \? vwapLine : undefined\}/);
  assert.match(src, /vwapBands=\{indicatorsOn \? vwapBandsLine : undefined\}/);
  assert.match(src, /ema=\{indicatorsOn \? emaLine : undefined\}/);
  assert.match(src, /showVolume=\{indicatorsOn && prefs\.showVolume !== false && volumeReal\}/);
});

test("ReviewCard and DayReviewScreen expose indicators, levels & zones and stay within line budget", () => {
  const card = read("components/ReviewCard.tsx");
  const screen = read("components/DayReviewScreen.tsx");
  const bar = read("components/DayReviewIndicatorBar.tsx");
  assert.match(card, /showIndicators showLevels=\{showLevels\}/);
  assert.match(screen, /<DayReviewIndicatorBar/);
  assert.ok(screen.split(/\r?\n/).length <= 450, "DayReviewScreen stays <= 450 lines");
  assert.match(bar, /Levels &amp; zones/);
  assert.match(bar, /200 EMA/);
  assert.match(bar, /Volume/);
});

test("useTradeLevels does not short-circuit 2-month-old 1m archive trades for 200 EMA", () => {
  const src = read("components/useTradeLevels.ts");
  assert.doesNotMatch(src, /ONE_MINUTE_MAX_AGE_MS/);
  assert.match(src, /day\.baseTimeframe === "1m"/);
});
