// QQEMoMoTV calculation (Chris 2026-12-16 23:52-23:54 CT: QQE/MomoTV are a big part of how he
// trades, MomoTV is required, the indicator engine should be one unified thing). Source of record:
// the QQEMoMoTV Pine v4 script Chris supplied 2026-12-17 00:00 CT, saved in MogSort
// indicators/qqemomotv.pine (Machdragon / Xiuying, MPL 2.0). This module is the calculation only:
// Wilder RSI -> EMA(rsi, Slow_Factor) = rsi_ma; atr_rsi = |rsi_ma - rsi_ma[1]|, smoothed by two
// EMAs of Wilder_Period = RSI_Period * 2 - 1 and scaled by the QQE factor into the band distance;
// long/short bands trail rsi_ma by that distance; trend flips on the Pine cross conditions and
// FastAtrRsiTL is the active band. MoMo side is the cloud colour rule (green when the trailing
// line sits below rsi_ma), and buy/sell crosses are the script's two alertconditions.
// Defaults are the supplied script's "slow" settings: RSI_Period 20, Slow_Factor 5, QQE 4.236,
// bands 33 / 50 / 67. No surface reads this yet; a chart proposal waits for Chris's eye.
//
// Seed policy (stated, not hidden): every EMA here seeds with the simple mean of its first
// `period` values, the house convention in lib/session-indicators.ts emaSeries, and the Wilder
// RSI averages seed the same way. Pine's built-in ema/rsi seeding is not identical, so values
// near the warm-up edge will differ from TradingView by a decaying amount; parity against
// Chris's chart is NOT claimed and still needs his chart values. Points are null until the
// full chain has warmed up (default settings: first point at bar index 101, the 102nd bar).
// Missing bars are never synthesized; the caller supplies the bars of one timeframe in order.

export const QQE_MOMO_CALC_VERSION = "qqe-momo-v1";

export interface QqeMomoSettings {
  rsiPeriod: number;
  slowFactor: number;
  qqeFactor: number;
  oversoldBand: number;
  midBand: number;
  overboughtBand: number;
}

export const QQE_MOMO_DEFAULT_SETTINGS: QqeMomoSettings = {
  rsiPeriod: 20,
  slowFactor: 5,
  qqeFactor: 4.236,
  oversoldBand: 33,
  midBand: 50,
  overboughtBand: 67,
};

export interface QqeMomoPoint {
  /** Bar open time, UTC milliseconds (the Candle convention). */
  time: number;
  /** EMA-smoothed RSI, the script's blue line. */
  rsiMa: number;
  /** The active trailing band, the script's orange line. */
  fastAtrRsiTl: number;
  longBand: number;
  shortBand: number;
  trend: 1 | -1;
  /** MoMo cloud side: "up" (green) when the trailing line is at or below rsi_ma, else "down". */
  momo: "up" | "down";
  /** alertcondition: rsi_ma crosses above FastAtrRsiTL on this bar. */
  buyCross: boolean;
  /** alertcondition: FastAtrRsiTL crosses above rsi_ma on this bar. */
  sellCross: boolean;
  /** rsi_ma crosses the mid band (50) either way on this bar, the script's S/R-test marker. */
  midCross: boolean;
}

export interface QqeMomoResult {
  calcVersion: typeof QQE_MOMO_CALC_VERSION;
  settings: QqeMomoSettings;
  /** One entry per input bar; null while the RSI -> smoothing -> band chain warms up. */
  points: Array<QqeMomoPoint | null>;
  /** Index of the first non-null point, or null when the series is too short. */
  firstPointIndex: number | null;
  unavailableReason: string | null;
}

/** EMA over a series with leading nulls: SMA seed over the first `period` non-null values. */
function emaOf(values: ReadonlyArray<number | null>, period: number): Array<number | null> {
  const out: Array<number | null> = values.map(() => null);
  const alpha = 2 / (period + 1);
  let ema: number | null = null;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value === null) continue;
    if (ema === null) {
      seedSum += value;
      seedCount += 1;
      if (seedCount === period) {
        ema = seedSum / period;
        out[i] = ema;
      }
    } else {
      ema = value * alpha + ema * (1 - alpha);
      out[i] = ema;
    }
  }
  return out;
}

/** Wilder RSI: gain/loss averages seed as the SMA of the first `period` changes, then Wilder-smooth. */
function wilderRsi(closes: readonly number[], period: number): Array<number | null> {
  const out: Array<number | null> = closes.map(() => null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) gainSum += change;
    else lossSum -= change;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  const rsi = () => (avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss));
  out[period] = rsi();
  for (let i = period + 1; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    out[i] = rsi();
  }
  return out;
}

export function computeQqeMomo(
  bars: readonly Pick<{ time: number; close: number }, "time" | "close">[],
  settings: QqeMomoSettings = QQE_MOMO_DEFAULT_SETTINGS,
): QqeMomoResult {
  const { rsiPeriod, slowFactor, qqeFactor } = settings;
  const invalid =
    !Number.isInteger(rsiPeriod) || rsiPeriod < 1
      ? "RSI period must be a positive integer"
      : !Number.isInteger(slowFactor) || slowFactor < 1
        ? "Slow factor must be a positive integer"
        : !(qqeFactor > 0)
          ? "QQE factor must be positive"
          : null;
  if (invalid) {
    return { calcVersion: QQE_MOMO_CALC_VERSION, settings, points: bars.map(() => null), firstPointIndex: null, unavailableReason: invalid };
  }

  const closes = bars.map((bar) => bar.close);
  const rsiMa = emaOf(wilderRsi(closes, rsiPeriod), slowFactor);
  const atrRsi: Array<number | null> = rsiMa.map((value, i) =>
    value !== null && i > 0 && rsiMa[i - 1] !== null ? Math.abs((rsiMa[i - 1] as number) - value) : null,
  );
  const wilderPeriod = rsiPeriod * 2 - 1;
  const dar = emaOf(emaOf(atrRsi, wilderPeriod), wilderPeriod).map((value) => (value === null ? null : value * qqeFactor));

  const longBand: Array<number | null> = bars.map(() => null);
  const shortBand: Array<number | null> = bars.map(() => null);
  const points: Array<QqeMomoPoint | null> = bars.map(() => null);
  let trend: 1 | -1 = 1;
  let firstPointIndex: number | null = null;

  for (let i = 0; i < bars.length; i += 1) {
    const rs = rsiMa[i];
    const distance = dar[i];
    if (rs === null || distance === null) continue;
    const prevLong = i > 0 ? longBand[i - 1] : null;
    const prevShort = i > 0 ? shortBand[i - 1] : null;
    const prevRs = i > 0 ? rsiMa[i - 1] : null;
    const newLong = rs - distance;
    const newShort = rs + distance;
    // Pine, verbatim: longband ratchets up only while rsi_ma holds above it.
    longBand[i] =
      prevLong !== null && prevRs !== null && prevRs > prevLong && rs > prevLong ? Math.max(prevLong, newLong) : newLong;
    // Pine as supplied repeats `RSIndex < shortband[1]` twice (the long side checks RSIndex[1]
    // first); preserved as written so the port matches the script Chris actually runs.
    shortBand[i] = prevShort !== null && rs < prevShort && rs < prevShort ? Math.min(prevShort, newShort) : newShort;

    // trend: cross(RSIndex, shortband[1]) -> 1; cross(longband[1], RSIndex) -> -1; else hold.
    // Pine cross(a, b) is crossover or crossunder: an equality touch on the previous bar
    // (a[1] == b[1]) still counts when this bar moves through, so compare with <= / >=,
    // not a strict sign flip. The band series is shifted: b is shortband[1], so the
    // previous comparison is RSIndex[1] against shortband[2].
    const prev2Long = i > 1 ? longBand[i - 2] : null;
    const prev2Short = i > 1 ? shortBand[i - 2] : null;
    const pineCross = (now: number | null, before: number | null) =>
      now !== null && before !== null && ((before <= 0 && now > 0) || (before >= 0 && now < 0));
    if (
      firstPointIndex !== null &&
      pineCross(prevShort === null ? null : rs - prevShort, prevRs === null || prev2Short === null ? null : prevRs - prev2Short)
    ) trend = 1;
    else if (
      firstPointIndex !== null &&
      pineCross(prevLong === null ? null : prevLong - rs, prev2Long === null || prevRs === null ? null : prev2Long - prevRs)
    ) trend = -1;

    const tl = trend === 1 ? (longBand[i] as number) : (shortBand[i] as number);
    const prev = i > 0 ? points[i - 1] : null;
    points[i] = {
      time: bars[i].time,
      rsiMa: rs,
      fastAtrRsiTl: tl,
      longBand: longBand[i] as number,
      shortBand: shortBand[i] as number,
      trend,
      momo: tl > rs ? "down" : "up",
      buyCross: prev !== null && prev.rsiMa <= prev.fastAtrRsiTl && rs > tl,
      sellCross: prev !== null && prev.fastAtrRsiTl <= prev.rsiMa && tl > rs,
      midCross:
        prevRs !== null &&
        ((prevRs <= settings.midBand && rs > settings.midBand) ||
          (prevRs >= settings.midBand && rs < settings.midBand)),
    };
    if (firstPointIndex === null) firstPointIndex = i;
  }

  return {
    calcVersion: QQE_MOMO_CALC_VERSION,
    settings,
    points,
    firstPointIndex,
    unavailableReason:
      firstPointIndex === null
        ? `Needs at least ${rsiPeriod + slowFactor + 2 * wilderPeriod - 1} bars for QQEMoMoTV warm-up (${bars.length} available)`
        : null,
  };
}
