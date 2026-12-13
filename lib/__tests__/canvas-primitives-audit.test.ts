import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SeriesAttachedParameter, Time } from "lightweight-charts";
import { PositionBoxPrimitive } from "../../components/PositionBoxPrimitive.ts";
import { SessionLevelsPrimitive } from "../../components/SessionLevelsPrimitive.ts";
import { DEFAULT_CARD_THEME } from "../shareCard.ts";
import type { LevelLine } from "../chart-levels.ts";
import type { Mark } from "../trade-marks.ts";

function createMockAttachment() {
  let requestUpdateCalls = 0;
  const attachment = {
    chart: {
      paneSize: () => ({ width: 390, height: 320 }),
      timeScale: () => ({
        timeToCoordinate: () => 120,
        options: () => ({ barSpacing: 6 }),
      }),
    },
    series: {
      priceToCoordinate: (price: number) => 200 - (price - 6000) * 4,
    },
    requestUpdate: () => {
      requestUpdateCalls += 1;
    },
  } as unknown as SeriesAttachedParameter<Time>;

  return {
    attachment,
    getRequestUpdateCalls: () => requestUpdateCalls,
  };
}

const SAMPLE_MARKS: readonly Mark[] = [
  {
    kind: "zone",
    layer: "actual",
    style: "solid",
    tone: "profit",
    t0: 1_732_000_000_000,
    t1: 1_732_000_300_000,
    p0: 6000,
    p1: 6012,
    basis: "stated",
  },
  {
    kind: "segment",
    layer: "plan",
    tone: "risk",
    dash: "dashed",
    t0: 1_732_000_000_000,
    t1: 1_732_000_300_000,
    p0: 5994,
    p1: 5994,
    basis: "stated",
  },
];

const SAMPLE_LEVELS: readonly LevelLine[] = [
  {
    price: 6050,
    price_ticks: 24200,
    role: "resistance",
    label: "6050.00 PDH",
    names: "PDH",
    keys: ["pdh_globex"],
    proxy: false,
    startAt: null,
  },
  {
    price: 5940,
    price_ticks: 23760,
    role: "support",
    label: "5940.00 PDL",
    names: "PDL",
    keys: ["pdl_globex"],
    proxy: false,
    startAt: null,
  },
];

test("PositionBoxPrimitive: paneViews() is reference-stable across lifecycle states", () => {
  const prim = new PositionBoxPrimitive();
  const initialViews = prim.paneViews();
  assert.ok(initialViews.length >= 2);
  assert.equal(prim.paneViews(), initialViews);

  const { attachment } = createMockAttachment();
  prim.attached(attachment);
  assert.equal(prim.paneViews(), initialViews);

  prim.update(SAMPLE_MARKS, DEFAULT_CARD_THEME);
  assert.equal(prim.paneViews(), initialViews);

  prim.detached();
  assert.equal(prim.paneViews(), initialViews);
});

test("PositionBoxPrimitive: detached() drops references, clears archivedRects, and is idempotent", () => {
  const prim = new PositionBoxPrimitive();
  const mock = createMockAttachment();
  prim.attached(mock.attachment);
  prim.update(SAMPLE_MARKS, DEFAULT_CARD_THEME);
  assert.equal(mock.getRequestUpdateCalls(), 1);
  assert.ok(prim.priceAxisViews().length > 0);

  prim.detached();
  prim.detached();

  assert.deepEqual(prim.getArchivedRects(), []);
  assert.deepEqual(prim.priceAxisViews(), []);

  prim.update(SAMPLE_MARKS, DEFAULT_CARD_THEME);
  assert.equal(mock.getRequestUpdateCalls(), 1, "update() after detached() must not call requestUpdate on old attachment");
});

test("PositionBoxPrimitive: autoscaleInfo() returns null when empty and caches range per marks reference", () => {
  const prim = new PositionBoxPrimitive();
  assert.equal(prim.autoscaleInfo(), null);

  prim.update(SAMPLE_MARKS, DEFAULT_CARD_THEME);
  const firstRange = prim.autoscaleInfo();
  assert.ok(firstRange?.priceRange);
  assert.equal(firstRange.priceRange.minValue, 5994);
  assert.equal(firstRange.priceRange.maxValue, 6012);

  // Theme-only update with the same marks array preserves the cached AutoscaleInfo reference.
  prim.update(SAMPLE_MARKS, { ...DEFAULT_CARD_THEME, boxOpacity: 0.5 });
  assert.equal(prim.autoscaleInfo(), firstRange);

  prim.update([], DEFAULT_CARD_THEME);
  assert.equal(prim.autoscaleInfo(), null);
});

test("SessionLevelsPrimitive: paneViews() is reference-stable and autoscaleInfo() always returns null", () => {
  const prim = new SessionLevelsPrimitive();
  const initialViews = prim.paneViews();
  assert.equal(initialViews.length, 2);
  assert.equal(prim.paneViews(), initialViews);
  assert.equal(prim.autoscaleInfo(), null);

  const mock = createMockAttachment();
  prim.attached(mock.attachment);
  assert.equal(prim.paneViews(), initialViews);
  assert.equal(prim.autoscaleInfo(), null);

  prim.update(SAMPLE_LEVELS, DEFAULT_CARD_THEME, 60_000, undefined, {
    mode: "tap",
    symbol: "MES",
    entryPrice: 6000,
    lastBarTime: 1_732_000_300_000,
  });
  assert.equal(prim.paneViews(), initialViews);
  assert.equal(prim.autoscaleInfo(), null, "distant session levels must never widen or compress the price scale");

  prim.detached();
  assert.equal(prim.paneViews(), initialViews);
  assert.equal(prim.autoscaleInfo(), null);
});

test("SessionLevelsPrimitive: detached() drops chart/series references cleanly and is idempotent", () => {
  const prim = new SessionLevelsPrimitive();
  const mock = createMockAttachment();
  prim.attached(mock.attachment);
  prim.update(SAMPLE_LEVELS, DEFAULT_CARD_THEME, 60_000, undefined, {
    mode: "tap",
    symbol: "MES",
    entryPrice: 6000,
  });
  assert.equal(mock.getRequestUpdateCalls(), 1);
  assert.ok(prim.priceAxisViews().length > 0);

  prim.detached();
  prim.detached();

  assert.deepEqual(prim.priceAxisViews(), []);
  assert.equal(prim.hitTestLevel(50, 200), null);

  prim.update(SAMPLE_LEVELS, DEFAULT_CARD_THEME, 60_000);
  assert.equal(mock.getRequestUpdateCalls(), 1, "update() after detached() must not call requestUpdate on old attachment");
});

test("TradeChart and ReviewChart enforce vertTouchDrag: false and include primitives in screenshots", () => {
  const tradeChartSrc = readFileSync(new URL("../../components/TradeChart.tsx", import.meta.url), "utf8");
  const reviewChartSrc = readFileSync(new URL("../../components/ReviewChart.tsx", import.meta.url), "utf8");

  assert.match(tradeChartSrc, /handleScroll:\s*\{\s*vertTouchDrag:\s*false\s*\}/);
  assert.match(tradeChartSrc, /takeScreenshot\(\s*true/);
  assert.match(reviewChartSrc, /<TradeChart\b/);
  assert.doesNotMatch(reviewChartSrc, /createChart\(/);
  assert.doesNotMatch(reviewChartSrc, /vertTouchDrag:\s*true/);
});

test("Canvas primitives use DPR-safe coordinate snapping and never call getComputedStyle() in draw paths", () => {
  const positionBoxSrc = readFileSync(new URL("../../components/PositionBoxPrimitive.ts", import.meta.url), "utf8");
  const sessionLevelsSrc = readFileSync(new URL("../../components/SessionLevelsPrimitive.ts", import.meta.url), "utf8");
  const chartPaintSrc = readFileSync(new URL("../chart-paint.ts", import.meta.url), "utf8");
  const tradeChartSrc = readFileSync(new URL("../../components/TradeChart.tsx", import.meta.url), "utf8");

  // PositionBoxPrimitive reads verticalPixelRatio from bitmap space and snaps via crisp().
  assert.match(positionBoxSrc, /useBitmapCoordinateSpace\(\(\{\s*verticalPixelRatio\s*\}\)\s*=>\s*verticalPixelRatio\)/);
  assert.match(positionBoxSrc, /\bcrisp\(/);

  // SessionLevelsPrimitive snaps hairline rays and pill strokes to half-pixel boundaries.
  assert.match(sessionLevelsSrc, /Math\.round\([^)]+\)\s*\+\s*0\.5/);
  assert.match(sessionLevelsSrc, /strokeRect\([^)]*\+\s*0\.5/);

  // AGENTS.md §3b.7: never call getComputedStyle() per frame in canvas/chart render paths.
  for (const [name, src] of [
    ["PositionBoxPrimitive.ts", positionBoxSrc],
    ["SessionLevelsPrimitive.ts", sessionLevelsSrc],
    ["chart-paint.ts", chartPaintSrc],
    ["TradeChart.tsx", tradeChartSrc],
  ] as const) {
    assert.doesNotMatch(src, /\bgetComputedStyle\s*\(/, `${name} must not call getComputedStyle()`);
  }
});
