// LV-1, docs/12 §3A and docs/24 §5. All session boundaries use America/New_York.
import {
  equityIndexSessionBounds, indexSessionCandles, offsetSessionDate, previousRegularSessionDate,
  readSessionWindow, sessionWeekMonday,
} from "./session.ts";
import { snapToTick, specFor, TIMEFRAME_MINUTES, toTicks } from "./trades.ts";
import { windowExtremes } from "./window-extremes.ts";
import type { Candle, Timeframe } from "./trades.ts";

// Prior-day extremes carry their session scope in the key and label: `pdh_globex`/`pdl_globex`
// span the whole prior Globex session, `pdh_rth`/`pdl_rth` only its RTH hours. There is no bare
// `pdh`/`pdl`: the two scopes print different prices, so a consumer must say which one it means.
const LABELS = {
  pdh_globex: "PDH Globex", pdl_globex: "PDL Globex", pdh_rth: "PDH RTH", pdl_rth: "PDL RTH",
  pdc: "PDC", rth_open: "RTH open", rth_close: "3 PM close", globex_open: "Globex open", onh: "ONH", onl: "ONL",
  pp: "PP", r1: "R1", s1: "S1", r2: "R2", s2: "S2", adr_high: "ADR High", adr_low: "ADR Low",
  adr_inner_high: "ADR inner high", adr_inner_low: "ADR inner low", week_high: "Wk high", week_low: "Wk low",
  h1_high: "1H high", h1_low: "1H low", h4_high: "4H high", h4_low: "4H low",
} as const;

export type ComputedLevelType = keyof typeof LABELS;

/** Display name of a level type (`PDH Globex`, `Wk high`). */
export const levelLabel = (type: ComputedLevelType) => LABELS[type];

/**
 * Legacy keys from before the scope-explicit rename, accepted only at input boundaries
 * (chart documents, saved recipes) so an old request keeps its meaning: bare `pdh`/`pdl`
 * always meant the full prior Globex session, and `rth_high`/`rth_low` were the prior
 * RTH extremes. Canonical output never emits these keys.
 */
const LEGACY_LEVEL_KEYS: Record<string, ComputedLevelType> = {
  pdh: "pdh_globex", pdl: "pdl_globex", rth_high: "pdh_rth", rth_low: "pdl_rth",
};

/** The canonical key for a requested level key, resolving legacy aliases; null when unknown. */
export function canonicalLevelKey(key: string): ComputedLevelType | null {
  if (key in LABELS) return key as ComputedLevelType;
  return LEGACY_LEVEL_KEYS[key] ?? null;
}

export interface ComputedLevel {
  key: ComputedLevelType;
  type: ComputedLevelType;
  label: (typeof LABELS)[ComputedLevelType] | "PDC (proxy)";
  price: number;
  price_ticks: number;
  formed_at?: string;
  /** When this value first became knowable (docs/42); absent = can't tell, never guessed. */
  known_at?: string;
  formula: string;
}

interface DailyRange {
  session_date: string;
  high: number;
  low: number;
}

export interface SettlementQuote {
  symbol: "MES" | "MNQ";
  sessionDate: string;
  availableAt: number;
  price: number;
  source: string;
  isProxy: boolean;
  alternatives?: Array<{ source: string; price: number }>;
}

const ET_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const calendarDate = (ms: number) => ET_DATE.format(ms);

/**
 * The LV-02 settlement pick from daily bars: Yahoo labels a session's daily bar by the calendar
 * date of its Globex open, so the prior session's quote is the close of the bar carrying that
 * label (docs/12 D-009). Pure; shared by the agent source (lib/agent/settlement.ts) and the
 * client loader (lib/settlement.ts), so both surfaces read the same bar the same way.
 */
export function settlementQuoteFromDailyBars(bars: readonly Candle[], symbol: SettlementQuote["symbol"], priorSessionDate: string): SettlementQuote | null {
  const label = calendarDate(equityIndexSessionBounds(priorSessionDate).open);
  const bar = bars.find((item) => calendarDate(item.time) === label);
  return bar ? { symbol, sessionDate: priorSessionDate, availableAt: equityIndexSessionBounds(priorSessionDate).close, price: bar.close, source: "Yahoo 1d close", isProxy: false } : null;
}

interface LevelSetInputs {
  prior_session: {
    session_date: string;
    high?: number;
    high_at?: string;
    low?: number;
    low_at?: string;
    settle?: number;
    settle_at?: string;
    settle_provenance?: Pick<SettlementQuote, "source" | "isProxy">;
  };
  prior_rth?: {
    open?: number;
    open_at?: string;
    high?: number;
    high_at?: string;
    low?: number;
    low_at?: string;
    close_1500?: number;
    close_at?: string;
  };
  overnight?: {
    globex_open?: number;
    open_at?: string;
    onh?: number;
    onh_at?: string;
    onh_known_at?: string;
    onl?: number;
    onl_at?: string;
    onl_known_at?: string;
  };
  adr?: { value?: number; inner_value?: number; history?: readonly DailyRange[]; length?: number; inner_length?: number; inner_multiplier?: number };
  week?: { week_high: number; week_high_at: string; week_high_known_at?: string; week_low: number; week_low_at: string; week_low_known_at?: string };
  /** Last completed 1H / 4H bar extremes on the 17:00 CT grid (Chris 2026-12-16: levels beside zones). */
  timeframe_bars?: {
    h1?: { high: number; high_at: string; low: number; low_at: string; known_at: string };
    h4?: { high: number; high_at: string; low: number; low_at: string; known_at: string };
  };
}

interface ComputeLevelsOptions {
  symbol: string;
  sessionDate: string;
  inputs: LevelSetInputs;
}

function level(
  symbol: string, type: ComputedLevelType, value: number | undefined, formula: string, formed_at?: string,
  label: ComputedLevel["label"] = LABELS[type], known_at?: string,
): ComputedLevel[] {
  if (value === undefined) return [];
  const price = snapToTick(value, symbol);
  const price_ticks = price === null ? null : toTicks(price, symbol);
  if (price === null || price_ticks === null || !Number.isSafeInteger(price_ticks)) return [];
  return [{ key: type, type, label, price, price_ticks, formula, ...(formed_at ? { formed_at } : {}), ...(known_at ? { known_at } : {}) }];
}

export function computeFloorPivots(h: number, l: number, c: number, symbol: string, knownAt?: string): ComputedLevel[] {
  if (![h, l, c].every(Number.isFinite) || h < l) return [];
  const pp = (h + l + c) / 3;
  return [
    ...level(symbol, "pp", pp, "(H + L + C)/3", undefined, LABELS.pp, knownAt),
    ...level(symbol, "r1", 2 * pp - l, "2·PP − L", undefined, LABELS.r1, knownAt),
    ...level(symbol, "s1", 2 * pp - h, "2·PP − H", undefined, LABELS.s1, knownAt),
    ...level(symbol, "r2", pp + (h - l), "PP + (H − L)", undefined, LABELS.r2, knownAt),
    ...level(symbol, "s2", pp - (h - l), "PP − (H − L)", undefined, LABELS.s2, knownAt),
  ];
}

/** Canon L-01 ADR bands: outer = open ± ADR14/2, inner = open ± ADR7/2 (no 0.33 multiplier). */
export function computeAdrBands(
  open: number, adrOuter: number, symbol: string, adrInner?: number, formedAt?: string,
): ComputedLevel[] {
  if (!Number.isFinite(adrOuter) || adrOuter < 0) return [];
  const outer = adrOuter / 2;
  const out: ComputedLevel[] = [
    ...level(symbol, "adr_high", open + outer, "Open + ADR14/2", formedAt, LABELS.adr_high, formedAt),
    ...level(symbol, "adr_low", open - outer, "Open − ADR14/2", formedAt, LABELS.adr_low, formedAt),
  ];
  if (adrInner !== undefined && Number.isFinite(adrInner) && adrInner >= 0) {
    const inner = adrInner / 2;
    out.push(
      ...level(symbol, "adr_inner_high", open + inner, "Open + ADR7/2", formedAt, LABELS.adr_inner_high, formedAt),
      ...level(symbol, "adr_inner_low", open - inner, "Open − ADR7/2", formedAt, LABELS.adr_inner_low, formedAt),
    );
  }
  return out;
}

/** Average over the latest completed sessions. A gap or duplicate leaves the range unavailable (OD-35). */
export function calculateAdrValue(history: readonly DailyRange[], sessionDate: string, length = 14): number | null {
  if (!Number.isSafeInteger(length) || length < 1 || history.length < length) return null;
  const ranges = new Map<string, DailyRange | null>();
  for (const range of history) {
    ranges.set(range.session_date, ranges.has(range.session_date) ? null : range);
  }
  let date = sessionDate;
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    date = previousRegularSessionDate(date);
    const range = ranges.get(date);
    if (!range || !Number.isFinite(range.high) || !Number.isFinite(range.low) || range.high < range.low) return null;
    sum += range.high - range.low;
  }
  return sum / length;
}

/** Sessions of daily ranges the ADR average reads (docs/12 LV-04). */
export const ADR_HISTORY_LENGTH = 14;
/** Sessions of daily ranges the Canon L-01 inner ADR average reads. */
export const ADR_INNER_HISTORY_LENGTH = 7;

/** The `length` completed regular sessions before `sessionDate`, most recent first: the walk `calculateAdrValue` reads. */
export function adrHistoryDates(sessionDate: string, length = ADR_HISTORY_LENGTH): string[] {
  const dates: string[] = [];
  let date = sessionDate;
  for (let i = 0; i < length; i += 1) {
    date = previousRegularSessionDate(date);
    dates.push(date);
  }
  return dates;
}

/** Turn session inputs into displayable levels. Missing inputs leave the corresponding levels absent. */
export function computeLevelsFromInputs({ symbol, sessionDate, inputs }: ComputeLevelsOptions): ComputedLevel[] {
  const { prior_session: prior, prior_rth: rth, overnight: on, adr, week, timeframe_bars: tf } = inputs;
  const { high, low } = prior;
  const settle = prior.settle_provenance?.source.trim() ? prior.settle : undefined;
  const isSettlementProxy = prior.settle_provenance?.isProxy;
  const priorBounds = equityIndexSessionBounds(prior.session_date);
  const todayBounds = equityIndexSessionBounds(sessionDate);
  const settleKnownMs = prior.settle_at ? Date.parse(prior.settle_at) : NaN;
  const pivotKnownAt = Number.isFinite(settleKnownMs)
    ? new Date(Math.max(priorBounds.close, settleKnownMs)).toISOString() : undefined;
  const pivots = high !== undefined && low !== undefined && settle !== undefined
    ? computeFloorPivots(high, low, settle, symbol, pivotKnownAt)
    : [];
  const average = adr?.value ?? (adr?.history ? calculateAdrValue(adr.history, sessionDate, adr.length ?? ADR_HISTORY_LENGTH) : null);
  const innerAverage = adr?.inner_value ?? (adr?.history ? calculateAdrValue(adr.history, sessionDate, adr.inner_length ?? ADR_INNER_HISTORY_LENGTH) : null);
  const bands = on?.globex_open !== undefined && average !== null
    ? computeAdrBands(on.globex_open, average, symbol, innerAverage ?? undefined, on.open_at ?? iso(todayBounds.open))
    : [];
  return [
    ...level(symbol, "pdh_globex", high, `High of prior Globex session ${prior.session_date}`, prior.high_at, LABELS.pdh_globex, iso(priorBounds.close)),
    ...level(symbol, "pdl_globex", low, `Low of prior Globex session ${prior.session_date}`, prior.low_at, LABELS.pdl_globex, iso(priorBounds.close)),
    ...level(symbol, "pdc", settle,
      `${isSettlementProxy ? "Settlement proxy" : "Settlement"} ${prior.session_date}`, prior.settle_at,
      isSettlementProxy ? "PDC (proxy)" : "PDC", prior.settle_at),
    ...level(symbol, "rth_open", rth?.open, "Open of prior 08:30 CT bar", rth?.open_at, LABELS.rth_open, rth?.open_at ?? iso(priorBounds.rthOpen)),
    ...level(symbol, "pdh_rth", rth?.high, `High of prior RTH ${prior.session_date}`, rth?.high_at, LABELS.pdh_rth, iso(priorBounds.rthClose)),
    ...level(symbol, "pdl_rth", rth?.low, `Low of prior RTH ${prior.session_date}`, rth?.low_at, LABELS.pdl_rth, iso(priorBounds.rthClose)),
    ...level(symbol, "rth_close", rth?.close_1500, "Close of prior 14:59 CT bar", rth?.close_at, LABELS.rth_close, rth?.close_at ?? iso(priorBounds.rthClose)),
    ...level(symbol, "globex_open", on?.globex_open, "Open of 17:00 CT bar", on?.open_at, LABELS.globex_open, on?.open_at ?? iso(todayBounds.open)),
    ...level(symbol, "onh", on?.onh, "Overnight high as of cutoff", on?.onh_at, LABELS.onh, on?.onh_known_at),
    ...level(symbol, "onl", on?.onl, "Overnight low as of cutoff", on?.onl_at, LABELS.onl, on?.onl_known_at),
    ...pivots,
    ...bands,
    ...level(symbol, "week_high", week?.week_high, "High of current Globex week as of cutoff", week?.week_high_at, LABELS.week_high, week?.week_high_known_at),
    ...level(symbol, "week_low", week?.week_low, "Low of current Globex week as of cutoff", week?.week_low_at, LABELS.week_low, week?.week_low_known_at),
    ...level(symbol, "h1_high", tf?.h1?.high, "High of last completed 1H bar (17:00 CT grid)", tf?.h1?.high_at, LABELS.h1_high, tf?.h1?.known_at),
    ...level(symbol, "h1_low", tf?.h1?.low, "Low of last completed 1H bar (17:00 CT grid)", tf?.h1?.low_at, LABELS.h1_low, tf?.h1?.known_at),
    ...level(symbol, "h4_high", tf?.h4?.high, "High of last completed 4H bar (17:00 CT grid)", tf?.h4?.high_at, LABELS.h4_high, tf?.h4?.known_at),
    ...level(symbol, "h4_low", tf?.h4?.low, "Low of last completed 4H bar (17:00 CT grid)", tf?.h4?.low_at, LABELS.h4_low, tf?.h4?.known_at),
  ];
}

function extremes(bars: readonly Candle[], barMs?: number) {
  const found = windowExtremes(bars);
  if (!found) return undefined;
  return {
    high: found.high, high_at: iso(found.highTime), ...(barMs ? { high_known_at: iso(found.highTime + barMs) } : {}),
    low: found.low, low_at: iso(found.lowTime), ...(barMs ? { low_known_at: iso(found.lowTime + barMs) } : {}),
  };
}

const iso = (time: number) => new Date(time).toISOString();

/**
 * Merge overlapping candle windows into the single series `extractSessionInputsFromCandles` reads.
 *
 * Precedence policy — stated here, in exactly one place: when two windows carry a bar for the
 * same timestamp, the FIRST copy wins. Callers pass their windows in precedence order (earlier
 * week days, then the prior/today session bars, then ADR history): a window loaded later may
 * re-deliver a bar an earlier window already supplied, and the session index reads a duplicated
 * timestamp as corrupt, so the copies must collapse to one — the first one supplied. The agent
 * levels path (lib/agent/levels.ts) and the client trade chart (lib/chart-levels.ts) both merge
 * through this helper, so the two surfaces can never feed the extractor different evidence.
 */
export function mergeCandleWindows(windows: readonly (readonly Candle[])[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const window of windows) {
    for (const bar of window) {
      if (!byTime.has(bar.time)) byTime.set(bar.time, bar);
    }
  }
  return [...byTime.values()];
}

/** The caller supplies native candles from the stated MES or MNQ series and timeframe. */
export function extractSessionInputsFromCandles(options: {
  symbol: "MES" | "MNQ";
  provider: string;
  providerSymbol: string;
  sessionDate: string;
  candles: readonly Candle[];
  timeframe: Timeframe;
  asOf: number;
  settlement?: SettlementQuote;
  adr?: LevelSetInputs["adr"];
}) {
  const { symbol, provider, providerSymbol, sessionDate, candles, timeframe, asOf, settlement, adr } = options;
  const spec = specFor(symbol);
  if (provider === "yahoo_finance" && providerSymbol !== spec?.yahooTicker) {
    throw new RangeError(`Expected ${spec?.yahooTicker} candles for ${symbol}, received ${providerSymbol}`);
  }
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const priorDate = previousRegularSessionDate(sessionDate);
  const prior = equityIndexSessionBounds(priorDate);
  const today = equityIndexSessionBounds(sessionDate);
  const index = indexSessionCandles(candles);
  const read = (from: number, to: number) => readSessionWindow(index, from, to, asOf, barMs);
  const previous = read(prior.open, prior.close);
  const rth = read(prior.rthOpen, prior.rthClose);
  const overnight = read(today.open, today.rthOpen);
  const rthOpen = read(prior.rthOpen, prior.rthOpen + barMs).bars[0];
  const globexOpen = read(today.open, today.open + barMs).bars[0];
  const rthClose = timeframe === "1m" ? read(prior.rthClose - barMs, prior.rthClose).bars[0] : undefined;
  const on = overnight.coverage.complete ? extremes(overnight.bars, barMs) : undefined;
  // Last completed 1H / 4H bar on the 17:00 CT grid (buckets anchored at today's Globex open,
  // so 4H boundaries are 17/21/01/05/09/13 CT, matching Mech resample_4h_sun17 and the
  // ZoneSupreme 4H constituents). Complete coverage of the bucket's trading time only, never
  // guessed: a bucket the 16:00-17:00 CT halt truncates (the 13:00 CT 4H bar, trading to the
  // 16:00 close) is a completed bar, as Mech resamples it, known at that close; a grid bucket
  // with no trading time at all (the halt hour, the weekend) is not a bar on any chart, so the
  // last completed bar is the one before it. A trading bucket with gaps withholds by name;
  // stepping back happens only over non-trading buckets, never over a gappy one.
  const completedBucket = (periodMs: number) => {
    const gridEnd = today.open + Math.floor((asOf - today.open) / periodMs) * periodMs;
    for (let step = 0; step < 64; step += 1) {
      const end = gridEnd - step * periodMs;
      const start = end - periodMs;
      let trading: { from: number; to: number } | undefined;
      for (let back = 0; back <= 7 && !trading; back += 1) {
        const date = offsetSessionDate(sessionDate, -back);
        // Session bounds exist for every calendar date; a weekend date is not a session.
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
        if (weekday === 0 || weekday === 6) continue;
        const bounds = equityIndexSessionBounds(date);
        const from = Math.max(start, bounds.open);
        const to = Math.min(end, bounds.close);
        if (to > from) trading = { from, to };
      }
      if (!trading) continue;
      const win = read(trading.from, trading.to);
      const complete = win.coverage.complete && win.coverage.to === trading.to && win.coverage.expectedBars > 0;
      const found = complete ? extremes(win.bars) : undefined;
      return {
        coverage: { ...win.coverage, partial: !complete },
        value: found && { high: found.high, high_at: found.high_at, low: found.low, low_at: found.low_at, known_at: iso(trading.to) },
      };
    }
    // Unreachable on the regular calendar (a trading bucket is at most a weekend back);
    // withhold by name rather than guess.
    const win = read(gridEnd - periodMs, gridEnd);
    return { coverage: { ...win.coverage, partial: true }, value: undefined };
  };
  const h1Bucket = completedBucket(60 * 60_000);
  const h4Bucket = completedBucket(4 * 60 * 60_000);
  const weekWindows = [];
  for (let day = sessionWeekMonday(sessionDate); day <= sessionDate; day = offsetSessionDate(day, 1)) {
    const bounds = equityIndexSessionBounds(day);
    weekWindows.push(read(bounds.open, bounds.close));
  }
  const week = weekWindows.every(({ coverage }) => coverage.complete)
    ? extremes(weekWindows.flatMap(({ bars }) => bars), barMs)
    : undefined;
  const knownSettle = settlement?.symbol === symbol && settlement.sessionDate === priorDate
    && Number.isFinite(settlement.price) && settlement.source.trim().length > 0
    && Number.isFinite(new Date(settlement.availableAt).getTime()) && settlement.availableAt <= asOf
    ? settlement : undefined;
  // ADR (LV-04): the daily ranges of the 14 completed sessions before this one, derived from the same
  // candle index when the caller did not inject an ADR input. A session counts only when its whole window
  // is present through its close (OD-35); a gap leaves the average uncomputed downstream, never guessed.
  const adrDates = adrHistoryDates(sessionDate);
  const adrRanges: DailyRange[] = [];
  let adrExpected = 0;
  let adrPresent = 0;
  for (const date of adrDates) {
    const bounds = equityIndexSessionBounds(date);
    const win = read(bounds.open, bounds.close);
    adrExpected += win.coverage.expectedBars;
    adrPresent += win.coverage.presentBars;
    const range = win.coverage.complete && win.coverage.to === bounds.close ? extremes(win.bars) : undefined;
    if (range) adrRanges.push({ session_date: date, high: range.high, low: range.low });
  }
  const adrCoverage = {
    sessionsExpected: adrDates.length,
    sessionsComplete: adrRanges.length,
    expectedBars: adrExpected,
    presentBars: adrPresent,
    complete: adrRanges.length === adrDates.length,
  };
  const inputs: LevelSetInputs = {
    prior_session: {
      session_date: priorDate,
      ...(previous.coverage.complete && previous.coverage.to === prior.close ? extremes(previous.bars) : undefined),
      settle: knownSettle?.price,
      settle_at: knownSettle && iso(knownSettle.availableAt),
      settle_provenance: knownSettle && { source: knownSettle.source, isProxy: knownSettle.isProxy },
    },
    prior_rth: {
      ...(rth.coverage.complete && rth.coverage.to === prior.rthClose ? extremes(rth.bars) : undefined),
      open: rthOpen?.open,
      open_at: rthOpen && iso(rthOpen.time),
      close_1500: rthClose?.close,
      close_at: rthClose && iso(prior.rthClose),
    },
    overnight: {
      globex_open: globexOpen?.open,
      open_at: globexOpen && iso(globexOpen.time),
      onh: on?.high, onh_at: on?.high_at, onh_known_at: on?.high_known_at,
      onl: on?.low, onl_at: on?.low_at, onl_known_at: on?.low_known_at,
    },
    adr: adr ?? (adrRanges.length ? { history: adrRanges } : undefined),
    week: week && {
      week_high: week.high, week_high_at: week.high_at, week_high_known_at: week.high_known_at,
      week_low: week.low, week_low_at: week.low_at, week_low_known_at: week.low_known_at,
    },
    timeframe_bars: { h1: h1Bucket.value, h4: h4Bucket.value },
  };
  return {
    symbol, provider, providerSymbol, calcVersion: "levels-v1", sessionDate, timeframe, asOf, inputs,
    coverage: {
      previous: { ...previous.coverage, partial: !previous.coverage.complete },
      rth: { ...rth.coverage, partial: !rth.coverage.complete },
      overnight: { ...overnight.coverage, partial: !overnight.coverage.complete },
      week: weekWindows.map(({ coverage }) => ({ ...coverage, partial: !coverage.complete })),
      h1: h1Bucket.coverage,
      h4: h4Bucket.coverage,
      adr: adrCoverage,
    },
  };
}
