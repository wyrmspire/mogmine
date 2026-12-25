// A made-up deck for the swipe trainer: candles invented by a fixed formula, drawn by the shared chart renderer.
// No real session, price or trade is in it.
import type { Candle } from "./trades.ts";
import { renderChartSvg } from "./chart-svg/render.ts";
import type { SwipePicture, SwipeTrainerCard, SwipeTrainerDeck } from "./swipe-trainer.ts";

const START = Date.UTC(2001, 0, 2, 14, 30);
const BAR_MS = 5 * 60_000;
const SYMBOL = "MADE UP";
const quarter = (price: number) => Math.round(price * 4) / 4;

interface Shape {
  card_id: string;
  caption: string;
  story: string;
  seed: number;
  /** Turning points: [bar, price]. Candles walk between them with invented noise. */
  path: readonly (readonly [number, number])[];
  noise: number;
  level?: { price: number; label: string };
}

const SHAPES: readonly Shape[] = [
  { card_id: "demo-01", caption: "Made-up chart, 5-minute candles", seed: 11, noise: 2.2, level: { price: 5000, label: "Yesterday low" },
    story: "Price drifts down for two hours, dips under yesterday's low and climbs back above it.",
    path: [[0, 5024], [10, 5014], [18, 5018], [30, 5003], [35, 4994], [39, 5004], [43, 5007]] },
  { card_id: "demo-02", caption: "Made-up chart, 5-minute candles", seed: 23, noise: 2.6,
    story: "Price moves back and forth in the same small area all morning.",
    path: [[0, 5006], [8, 5012], [15, 5003], [23, 5011], [31, 5004], [38, 5010], [43, 5007]] },
  { card_id: "demo-03", caption: "Made-up chart, 5-minute candles", seed: 37, noise: 1.8, level: { price: 5020, label: "Morning high" },
    story: "Price breaks over the morning high, then comes back down to touch it.",
    path: [[0, 5000], [9, 5018], [17, 5009], [27, 5031], [32, 5034], [40, 5022], [43, 5021]] },
  { card_id: "demo-04", caption: "Made-up chart, 5-minute candles", seed: 41, noise: 1.5,
    story: "Price falls fast in the first half hour and then goes quiet.",
    path: [[0, 5040], [6, 5012], [12, 5016], [20, 5011], [30, 5014], [43, 5012]] },
  { card_id: "demo-05", caption: "Made-up chart, 5-minute candles", seed: 59, noise: 3.4, level: { price: 5025, label: "Yesterday high" },
    story: "Price reaches up to yesterday's high three times.",
    path: [[0, 5002], [11, 5024], [18, 5010], [26, 5024], [33, 5012], [41, 5024], [43, 5022]] },
];

const BARS = 44;

/** The same shape always gives the same candles. */
export function demoCandles(shape: Pick<Shape, "seed" | "path" | "noise">): Candle[] {
  let seed = shape.seed;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const priceAt = (bar: number) => {
    const next = Math.max(1, shape.path.findIndex(([at]) => at >= bar));
    const [fromBar, from] = shape.path[next - 1];
    const [toBar, to] = shape.path[next];
    return from + ((bar - fromBar) / (toBar - fromBar)) * (to - from);
  };
  for (let i = 0; i < 5; i += 1) random();
  let open = quarter(shape.path[0][1]);
  return Array.from({ length: BARS }, (_, i) => {
    const close = quarter(priceAt(i) + (random() - 0.5) * 2 * shape.noise);
    const high = quarter(Math.max(open, close) + random() * shape.noise);
    const low = quarter(Math.min(open, close) - random() * shape.noise);
    const candle = { time: START + i * BAR_MS, open, high, low, close, volume: Math.round(600 + random() * 900 + Math.abs(close - open) * 180) };
    open = close;
    return candle;
  });
}

export function demoPictureSvg(shape: Shape, width: number, height: number): string {
  return renderChartSvg({
    symbol: SYMBOL, timeframe: "5m", width, height, theme: "dark",
    from: new Date(START).toISOString(), to: new Date(START + BARS * BAR_MS).toISOString(),
    layers: { candles: true, volume: "overlay", levels: shape.level ? [{ ...shape.level, role: "neutral" }] : [] },
  }, demoCandles(shape), { compactHeader: true })
    // The renderer says its candles are archived. These are not.
    .replace(/<desc>[\s\S]*?<\/desc>/, "<desc>Made-up candles for trying the swipe trainer. Not a real market day.</desc>");
}

const picture = (shape: Shape, width: number, height: number): SwipePicture => ({
  src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoPictureSvg(shape, width, height))}`, width, height,
});

const card = (shape: Shape): SwipeTrainerCard => ({
  card_id: shape.card_id, caption: shape.caption, session_date: null, story: shape.story,
  picture: picture(shape, 380, 330), wide: picture(shape, 1000, 520),
});

export const SWIPE_DEMO_SHAPES = SHAPES;

export const SWIPE_DEMO_DECK: SwipeTrainerDeck = {
  deck_id: "demo-swipe-trainer",
  deck_version: "1",
  question: "Would you stop and look here?",
  cards: SHAPES.map(card),
};
