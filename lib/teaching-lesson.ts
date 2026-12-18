// Teaching lesson v1 (chart-surfaces slice 4): one sweep & reclaim
// lesson, synthetic specimen at Chris's average scale (15 stop /
// 20 target, 2026-12-16). Pure geometry + dial evaluation so the
// picture, the readouts and the tests can never disagree. The short
// specimen reuses the PracticeReviewStudio geometry (DEV medians,
// geometry only); the long lesson is its exact mirror, labelled
// synthetic either way. No market data, no outcome until reveal.

export type LessonSide = "short" | "long";
export type AnchorLetter = "A" | "B" | "C";
export type SkillStep = "Find" | "Measure" | "Place" | "Filter" | "Replay" | "Explain";

export interface LessonDials {
  /** Minimum reclaim back through the level, points. */
  reclaimMin: number;
  /** Maximum reclaim distance past the level before it is a chase, points. */
  distanceCap: number;
  /** Stop buffer beyond the anchor, ticks (MES tick = 0.25). */
  bufferTicks: number;
}

export const DEFAULT_DIALS: LessonDials = { reclaimMin: 2, distanceCap: 8, bufferTicks: 4 };
export const TICK = 0.25;
export const TARGET_POINTS = 20;

/** [open, high, low, close], 19 five-min bars 08:30-10:00 CT, decision 10:05. */
export const SPECIMEN_CANDLES: readonly (readonly [number, number, number, number])[] = [
  [5962, 5968, 5956, 5966], [5966, 5974, 5963, 5972],
  [5972, 5976, 5966, 5969], [5969, 5979, 5967, 5977],
  [5977, 5986, 5974, 5983], [5983, 5988, 5978, 5981],
  [5981, 5991, 5979, 5989], [5989, 5999, 5986, 5996],
  [5996, 6005, 5993, 6002], [6002, 6015, 5999, 6008],
  [6008, 6010, 5998, 6001], [6001, 6004, 5993, 5996],
  [5996, 6000, 5989, 5992], [5992, 5997, 5986, 5994],
  [5994, 6007, 5992, 6001], [6001, 6003, 5994, 5997],
  [5997, 5999, 5990, 5993], [5993, 5996, 5985, 5988],
  [5988, 6001.5, 5986, 5987.5],
];
export const SPECIMEN_VOLUMES = [31, 36, 28, 34, 39, 30, 37, 44, 42, 48, 46, 38, 33, 29, 41, 35, 31, 27, 45];

/** Synthetic future, drawn only after reveal: obstacle first, then target. */
export const SPECIMEN_FUTURE: readonly (readonly [number, number, number, number])[] = [
  [5987.5, 5990, 5980, 5982], [5982, 5984, 5975.5, 5978],
  [5978, 5983, 5977, 5981], [5981, 5982, 5972, 5973.5],
  [5973.5, 5975, 5966.5, 5968],
];

const LEVEL = 5992; // PDH short / PDL long after mirror
const REF_SHORT = 5987.5;
const OBSTACLE_SHORT = 5976;

export interface Anchor {
  letter: AnchorLetter;
  name: string;
  barIndex: number;
  /** Anchor price on the short specimen; mirrored for long. */
  price: number;
  eventTime: string;
  knownAt: string;
}

export const ANCHORS: readonly Anchor[] = [
  { letter: "A", name: "Sweep wick", barIndex: 18, price: 6001.5, eventTime: "10:00", knownAt: "10:05" },
  { letter: "B", name: "Confirmed swing", barIndex: 14, price: 6007, eventTime: "09:40", knownAt: "09:50" },
  { letter: "C", name: "Session extreme", barIndex: 9, price: 6015, eventTime: "09:15", knownAt: "09:20" },
];

/** Mirror a short-specimen price into the long lesson (level stays 5992). */
export function lessonPrice(side: LessonSide, shortPrice: number): number {
  return side === "short" ? shortPrice : 2 * LEVEL - shortPrice;
}

export function lessonCandles(side: LessonSide, future = false) {
  const src = future ? SPECIMEN_FUTURE : SPECIMEN_CANDLES;
  return src.map(([o, h, l, c]) =>
    side === "short"
      ? ([o, h, l, c] as const)
      : ([lessonPrice(side, o), lessonPrice(side, l), lessonPrice(side, h), lessonPrice(side, c)] as const),
  );
}

export interface LessonRead {
  side: LessonSide;
  levelLabel: "PDH" | "PDL";
  level: number;
  ref: number;
  anchor: Anchor;
  anchorPrice: number;
  stop: number;
  risk: number;
  target: number;
  obstacle: number;
  /** R actually available to the first obstacle; headline, not destination. */
  obstacleR: number;
  sweep: number;
  reclaim: number;
  pass: boolean;
  reasons: string[];
  dialLine: string;
  diffLine: string;
  chain: readonly { step: SkillStep; value: string; sheet: string }[];
}

const fmt = (n: number) => n.toFixed(2);

export function evaluateLesson(
  side: LessonSide,
  anchorLetter: AnchorLetter,
  dials: LessonDials,
  revealed: boolean,
): LessonRead {
  const dir = side === "short" ? -1 : 1; // direction of travel toward target
  const levelLabel = side === "short" ? "PDH" : "PDL";
  const ref = lessonPrice(side, REF_SHORT);
  const obstacle = lessonPrice(side, OBSTACLE_SHORT);
  const anchor = ANCHORS.find((a) => a.letter === anchorLetter) ?? ANCHORS[0];
  const anchorPrice = lessonPrice(side, anchor.price);
  const stop = anchorPrice - dir * dials.bufferTicks * TICK;
  const risk = Math.abs(stop - ref);
  const target = ref + dir * TARGET_POINTS;
  const obstacleR = Math.abs(obstacle - ref) / risk;
  // Sweep is a specimen fact (the wick, anchor A), not a function of
  // which stop anchor is chosen: B/C are earlier highs, not the sweep.
  const sweep = Math.abs(ANCHORS[0].price - LEVEL);
  const reclaim = Math.abs(ref - LEVEL);

  const reasons: string[] = [];
  if (dials.reclaimMin > dials.distanceCap) {
    reasons.push(`min ${fmt(dials.reclaimMin)} above cap ${fmt(dials.distanceCap)} — no reclaim can pass`);
  } else {
    if (reclaim < dials.reclaimMin) reasons.push(`reclaim ${fmt(reclaim)} under min ${fmt(dials.reclaimMin)}`);
    if (reclaim > dials.distanceCap) reasons.push(`reclaim ${fmt(reclaim)} past cap ${fmt(dials.distanceCap)} — chasing`);
  }
  const pass = reasons.length === 0;

  const base = evaluateBase(side);
  const sameStop = Math.abs(stop - base.stop) < 1e-9;
  const diffLine = anchorLetter === "A" && sameStop && pass === base.pass
    ? "vs. default A / Same decision · passes · same stop"
    : `vs. default A / stop ${stop > base.stop ? "+" : ""}${fmt(stop - base.stop)} · risk ${fmt(risk)} pt · ${pass ? "passes" : "filtered out"}`;

  const dialLine =
    `Reclaim ${side === "short" ? "below" : "above"} ${levelLabel} ${fmt(reclaim)} pt / Min ${fmt(dials.reclaimMin)} pt / ` +
    `Cap ${fmt(dials.distanceCap)} pt / Buffer ${dials.bufferTicks} ticks / ${pass ? "PASS" : "FILTER"} · ` +
    `first obstacle ${fmt(obstacle)} = ${obstacleR.toFixed(2)}R · target ${fmt(target)} = ${fmt(TARGET_POINTS)} pt`;

  const chain: LessonRead["chain"] = [
    { step: "Find", value: `${levelLabel} ${fmt(LEVEL)}`, sheet: `Find the prior level first. ${levelLabel} ${fmt(LEVEL)} is the line the sweep has to prove itself against — nothing else on the picture matters until this is named.` },
    { step: "Measure", value: `sweep ${fmt(sweep)} pt`, sheet: `Measure, don't eyeball. The sweep wick reached ${fmt(sweep)} pt past ${levelLabel}; price has reclaimed ${fmt(reclaim)} pt back through it at the decision.` },
    { step: "Place", value: `${anchor.letter} ${fmt(stop)}`, sheet: `Place the stop where the premise dies: anchor ${anchor.letter} (${fmt(anchorPrice)}, known ${anchor.knownAt}) plus ${dials.bufferTicks} ticks buffer = ${fmt(stop)}. Risk ${fmt(risk)} pt from ref ${fmt(ref)}.` },
    { step: "Filter", value: pass ? "Pass" : "Filter", sheet: pass ? `Filter passes: reclaim ${fmt(reclaim)} pt sits between min ${fmt(dials.reclaimMin)} and cap ${fmt(dials.distanceCap)}. First obstacle ${fmt(obstacle)} is ${obstacleR.toFixed(2)}R away — that is the R actually available first, not the ${fmt(TARGET_POINTS)} pt destination.` : `Filter stops this one: ${reasons.join("; ")}. Waiting is a first-class answer.` },
    { step: "Replay", value: revealed ? "Revealed" : "Hidden", sheet: revealed ? "Replay is open: the synthetic future reached the first obstacle, bounced, then travelled to target. Judge the decision you wrote before reveal, not the outcome." : "Replay stays hidden until your answer is written. The future side of the decision line is blank on purpose." },
    { step: "Explain", value: "Retained", sheet: `Explain it in one plain sentence: ${fmt(anchorPrice)} ${side === "short" ? "+" : "−"} ${fmt(dials.bufferTicks * TICK)} = ${fmt(stop)}; the opposite prior level stays fixed. If the sentence needs the outcome, it is not an explanation yet.` },
  ];

  return {
    side, levelLabel, level: LEVEL, ref, anchor, anchorPrice, stop, risk,
    target, obstacle, obstacleR, sweep, reclaim, pass, reasons,
    dialLine, diffLine, chain,
  };
}

function evaluateBase(side: LessonSide): { stop: number; pass: boolean } {
  const dir = side === "short" ? -1 : 1;
  const stop = lessonPrice(side, ANCHORS[0].price) - dir * DEFAULT_DIALS.bufferTicks * TICK;
  const reclaim = Math.abs(lessonPrice(side, REF_SHORT) - LEVEL);
  return { stop, pass: reclaim >= DEFAULT_DIALS.reclaimMin && reclaim <= DEFAULT_DIALS.distanceCap };
}
