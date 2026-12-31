// Server only. Daily `MES=F` 1m archive top-up (ROADMAP RM-A2). A TypeScript port of
// `scripts/databento/forward_fill_yahoo.py`. It writes completed CME sessions only, never touches a session that
// Databento covers, never deletes, and stops rather than guess when Yahoo's continuous series switches contract.
// The Yahoo seam: Yahoo's 1m product never publishes the ET day seam for CME equity futures - the 23:59 ET
// bar is absent and 00:00-00:08 ET arrive with null quotes (MES=F, ES=F and the outrights alike, in every
// window shape; verified 2026-12-05, notes/handoffs/2026-12-05-w25-b-midnight-block.md). Those minutes can
// only ever land from Databento or TradingView rows. Reconciliation names them (source_gap_ranges) so a
// session that is partial only at the seam is never mistaken for an unexplained hole.
import { fromZonedInput, toZonedInput } from "../time.ts";
import type { Candle } from "../trades.ts";
import type { YahooAttemptReceipt, YahooCandlesReceipt } from "./yahoo.ts";

export const TOP_UP_SYMBOL = "MES=F";
const CHICAGO = "America/Chicago";
const DAY_MS = 86_400_000;
const TICK = 0.25;
const QUARTERS = "HMUZ";
/** Yahoo serves `1m` for 30 days; stay inside it. */
const LOOKBACK_DAYS = 29;
/** Recent sessions are re-read on every run, so one that was skipped or short gets another chance. */
const REFRESH_DAYS = 5;
const CHUNK_DAYS = 7;
/** Yahoo futures data lags by about ten minutes. */
const SETTLE_MS = 15 * 60_000;
/** Minimum overlap used for statistical roll/seam estimates; sparse sessions can use context. */
const MIN_COMMON_BARS = 30;

export type ArchiveSource = "databento" | "tradingview" | "yahoo_finance";
export interface ArchiveRow {
  symbol: string; timeframe: "1m"; ts: string;
  open: number; high: number; low: number; close: number; volume: number;
  source: "yahoo_finance";
}
export interface StoredSessionBar {
  ts: string;
  source: ArchiveSource;
}
export interface RollRow {
  symbol: string; session_date: string; from_contract: string; to_contract: string;
  spread: number; source: "yahoo_finance"; evidence: Record<string, unknown>;
}
export interface JobResult {
  status: "success" | "partial" | "failed"; bars: number; result: Record<string, unknown>; error?: string;
}
export interface TopUpStore {
  lastCandleTs(): Promise<string | null>;
  /** The contract in force on a session: the newest roll at or before it. */
  contractAsOf(sessionDate: string): Promise<string | null>;
  databentoSessions(fromSession: string): Promise<Set<string>>;
  databentoCloses(fromIso: string): Promise<Array<{ ts: string; close: number }>>;
  readStoredSessionBars?(symbol: string, timeframe: "1m", sessionDate: string): Promise<StoredSessionBar[]>;
  upsertCandles(rows: ArchiveRow[]): Promise<void>;
  upsertCoverage(
    sessionDate: string,
    expectedTimestamps: number[],
    receivedTimestamps: number[],
    source?: ArchiveSource,
  ): Promise<void>;
  upsertRoll(row: RollRow): Promise<void>;
  startJob(rangeFrom: string, rangeTo: string, kind?: "daily" | "repair"): Promise<string>;
  finishJob(id: string, result: JobResult): Promise<void>;
}
export type FetchBars = (ticker: string, from: Date, to: Date) => Promise<Candle[]>;

/** A fetch that also reports how each attempt ended, per the archive-repair receipt contract. */
export type FetchBarsWithReceipt = (ticker: string, from: Date, to: Date) => Promise<{ candles: Candle[]; receipt: YahooCandlesReceipt }>;

/** One chunk's preserved attempt outcomes: requested bounds plus each attempt's result and returned bounds. */
export interface ChunkAttemptReceipt {
  ticker: string;
  from: string;
  to: string;
  dated: YahooAttemptReceipt;
  trailing_range_attempt: YahooAttemptReceipt;
}

/**
 * What a no-bar window may be called. "legitimately_empty" only when the session calendar says the
 * window held no expected session minutes and neither attempt failed upstream; anything else stays
 * "no_data_unclassified" — calendar absence is not evidence that Yahoo failed, and an empty answer
 * is not a confirmed closed session.
 */
export function classifyNoBarWindow(input: {
  expectedSessionMinutes: number;
  dated: YahooAttemptReceipt;
  trailingRangeAttempt: YahooAttemptReceipt;
}): "legitimately_empty" | "no_data_unclassified" {
  if (input.expectedSessionMinutes > 0) return "no_data_unclassified";
  if (input.dated.outcome === "upstream_error" || input.trailingRangeAttempt.outcome === "upstream_error") return "no_data_unclassified";
  return "legitimately_empty";
}

export interface TopUpSessionSummary {
  session_date: string;
  bars: number;
  expected_bars: number;
  contract: string;
  missing_ranges: string[];
  /** Missing ranges inside the Yahoo seam (23:59-00:08 ET): the source never publishes these minutes. */
  source_gap_ranges: string[];
  /** Missing ranges anywhere else: a hole no known source behaviour explains. */
  unexpected_missing_ranges: string[];
  status: "complete" | "partial" | "missing";
  source: ArchiveSource;
  first_ts: string | null;
  last_ts: string | null;
}

export interface TopUpSummary {
  status: "success" | "partial"; bars: number;
  job_id: string;
  /** Per-chunk attempt receipts, present only when the fetch reported them (repair runs). */
  attempts?: ChunkAttemptReceipt[];
  sessions: TopUpSessionSummary[];
  skipped: Array<{ session_date: string; reason: string }>;
  /** Set when the archive is older than Yahoo's lookback, so some sessions can no longer be fetched. */
  gap?: { last_archived: string; resumed_from_session: string };
}

/** CME trade date: from 17:00 Chicago a timestamp belongs to the next day's session. */
export function sessionDateOf(ms: number): string {
  const wall = toZonedInput(new Date(ms), CHICAGO);
  const date = wall.slice(0, 10);
  return Number(wall.slice(11, 13)) >= 17 ? addDays(date, 1) : date;
}

/** 17:00 Chicago the day before, up to (not including) 16:00 Chicago on the session date. */
export function sessionWindow(sessionDate: string): { start: number; end: number } {
  return {
    start: fromZonedInput(`${addDays(sessionDate, -1)}T17:00`, CHICAGO).getTime(),
    end: fromZonedInput(`${sessionDate}T16:00`, CHICAGO).getTime(),
  };
}

const NEW_YORK = "America/New_York";

/** The minutes Yahoo's 1m product does not publish at the ET day seam: 23:59 ET and 00:00-00:08 ET. */
export function isYahooSeamMinute(ms: number): boolean {
  const wall = toZonedInput(new Date(ms), NEW_YORK);
  const hour = Number(wall.slice(11, 13));
  const minute = Number(wall.slice(14, 16));
  return (hour === 23 && minute === 59) || (hour === 0 && minute <= 8);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function nextContract(contract: string): string {
  const prefix = contract.slice(0, -2);
  const index = QUARTERS.indexOf(contract.slice(-2, -1));
  if (index < 0) throw new Error(`Unrecognised contract ${contract}`);
  const year = (Number(contract.slice(-1)) + (index === 3 ? 1 : 0)) % 10;
  return `${prefix}${QUARTERS[(index + 1) % 4]}${year}`;
}

/** `MESZ6` → `MESZ26.CME`, picking the decade nearest the reference year. */
export function yahooContractTicker(contract: string, referenceYear: number): string {
  let year = referenceYear - (referenceYear % 10) + Number(contract.slice(-1));
  if (year < referenceYear - 2) year += 10;
  if (year > referenceYear + 7) year -= 10;
  return `${contract.slice(0, -1)}${String(year % 100).padStart(2, "0")}.CME`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface ContractMatch {
  selected: "current" | "following"; common_bars: number; median_abs_error: number; spread: number | null;
  /** Set when the continuous series switched current -> following inside this session. */
  switch?: { at: string; current_bars: number; following_bars: number; minority_bars: number };
}

/**
 * Which contract the continuous series printed in one session. `null` means too few shared bars to tell.
 * A clean single current -> following switch inside the session is a roll that happens mid-session
 * (Yahoo flips the continuous series when it flips, not at the session boundary): it returns
 * selected "following" with the switch named, and the caller writes the bars as printed and records
 * the roll that session. Throws when the switch is messy/interleaved, runs in reverse, or the series
 * matches neither contract; the caller skips that one session rather than failing the whole job.
 */
export function matchContract(continuous: Candle[], current: Candle[], following: Candle[]): ContractMatch | null {
  const now = new Map(current.map((bar) => [bar.time, bar.close]));
  const next = new Map(following.map((bar) => [bar.time, bar.close]));
  const all = continuous.flatMap((bar) => {
    const a = now.get(bar.time);
    const b = next.get(bar.time);
    return a == null || b == null ? [] : [{ time: bar.time, close: bar.close, a, b }];
  });
  if (all.length < MIN_COMMON_BARS) return null;
  const votesFollowing = all.map((row) => Math.abs(row.close - row.b) < Math.abs(row.close - row.a));
  const votes = votesFollowing.filter(Boolean).length;
  const selected = votes / all.length > 0.5 ? "following" : "current";
  const minority = Math.min(votes, all.length - votes);
  const tolerance = Math.max(5, Math.floor(all.length / 50));
  if (minority > tolerance) {
    // Best single current -> following split: fewest bars voting against their segment.
    let bestSplit = -1;
    let bestErrors = Infinity;
    let followingBefore = 0;
    for (let k = 1; k < all.length; k += 1) {
      if (votesFollowing[k - 1]) followingBefore += 1;
      const errors = followingBefore + (all.length - k - (votes - followingBefore));
      if (errors < bestErrors) { bestErrors = errors; bestSplit = k; }
    }
    if (bestErrors > tolerance) {
      throw new Error(`Yahoo continuous series appears to switch contract inside one session (${minority} minority bars)`);
    }
    const segmentErrors = all.map((row, i) => Math.abs(row.close - (i < bestSplit ? row.a : row.b)));
    const error = median(segmentErrors);
    if (error > TICK) throw new Error("Yahoo continuous series is more than one tick from both candidate contracts");
    const aroundSwitch = all.slice(Math.max(0, bestSplit - 30), bestSplit + 30);
    return {
      selected: "following", common_bars: all.length, median_abs_error: error,
      spread: median(aroundSwitch.map((row) => row.b - row.a)),
      switch: {
        at: new Date(all[bestSplit].time).toISOString(),
        current_bars: bestSplit, following_bars: all.length - bestSplit, minority_bars: bestErrors,
      },
    };
  }
  const error = median(all.map((row) => Math.abs(row.close - (selected === "following" ? row.b : row.a))));
  if (error > TICK) throw new Error("Yahoo continuous series is more than one tick from both candidate contracts");
  return {
    selected, common_bars: all.length, median_abs_error: error,
    spread: median(all.slice(0, 60).map((row) => row.b - row.a)),
  };
}

async function fetchChunked(
  fetchBars: FetchBars,
  ticker: string,
  from: number,
  to: number,
  fetchWithReceipt?: FetchBarsWithReceipt,
  attempts?: ChunkAttemptReceipt[],
): Promise<Candle[]> {
  const byTime = new Map<number, Candle>();
  for (let cursor = from; cursor < to; cursor += CHUNK_DAYS * DAY_MS) {
    const end = Math.min(cursor + CHUNK_DAYS * DAY_MS, to);
    let chunkBars: Candle[];
    if (fetchWithReceipt) {
      const { candles, receipt } = await fetchWithReceipt(ticker, new Date(cursor), new Date(end));
      chunkBars = candles;
      attempts?.push({
        ticker,
        from: new Date(cursor).toISOString(),
        to: new Date(end).toISOString(),
        dated: receipt.dated,
        trailing_range_attempt: receipt.trailing_range_attempt,
      });
    } else {
      chunkBars = await fetchBars(ticker, new Date(cursor), new Date(end));
    }
    for (const bar of chunkBars) {
      if (bar.time % 60_000 === 0 && bar.time >= cursor && bar.time < end) byTime.set(bar.time, bar);
    }
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function bySession(bars: Candle[]): Map<string, Candle[]> {
  const sessions = new Map<string, Candle[]>();
  for (const bar of bars) {
    const date = sessionDateOf(bar.time);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const window = sessionWindow(date);
    if (bar.time < window.start || bar.time >= window.end) continue; // the 16:00–17:00 break
    const list = sessions.get(date);
    if (list) list.push(bar); else sessions.set(date, [bar]);
  }
  return sessions;
}

const SOURCE_RANK: Record<ArchiveSource, number> = {
  yahoo_finance: 1,
  tradingview: 2,
  databento: 3,
};

function higherSource(a: ArchiveSource | undefined, b: ArchiveSource): ArchiveSource {
  return !a || SOURCE_RANK[b] > SOURCE_RANK[a] ? b : a;
}

function enumerateSessions(fetchStart: number, fetchEnd: number): string[] {
  if (fetchEnd <= fetchStart) return [];
  const first = sessionDateOf(fetchStart);
  const last = sessionDateOf(fetchEnd - 1);
  const dates: string[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const { start, end } = sessionWindow(date);
    if (end <= fetchStart || start >= fetchEnd) continue;
    dates.push(date);
  }
  return dates;
}

export function reconcileSessionCoverage(
  windowStart: number,
  windowEnd: number,
  storedBars: readonly StoredSessionBar[],
  upsertedBars: readonly Candle[],
) {
  const byTime = new Map<number, ArchiveSource>();
  for (const bar of storedBars) {
    const ms = Date.parse(bar.ts);
    if (Number.isFinite(ms) && ms >= windowStart && ms < windowEnd && ms % 60_000 === 0) {
      byTime.set(ms, higherSource(byTime.get(ms), bar.source));
    }
  }
  for (const bar of upsertedBars) {
    if (bar.time >= windowStart && bar.time < windowEnd && bar.time % 60_000 === 0) {
      byTime.set(bar.time, higherSource(byTime.get(bar.time), "yahoo_finance"));
    }
  }
  const timestamps = [...byTime.keys()].sort((a, b) => a - b);
  let source: ArchiveSource = "yahoo_finance";
  for (const barSource of byTime.values()) source = higherSource(source, barSource);
  const expected = expectedSessionMinutes(windowStart, windowEnd);
  const missingRanges = calculateMissingRanges(expected, timestamps);
  const sourceGapRanges = calculateMissingRanges(expected.filter(isYahooSeamMinute), timestamps);
  const unexpectedMissingRanges = calculateMissingRanges(expected.filter((ts) => !isYahooSeamMinute(ts)), timestamps);
  const status: "complete" | "partial" | "missing" = missingRanges.length
    ? (timestamps.length > 0 ? "partial" : "missing")
    : "complete";
  return {
    timestamps,
    expected,
    missingRanges,
    sourceGapRanges,
    unexpectedMissingRanges,
    status,
    source,
    first_ts: timestamps.length ? new Date(timestamps[0]).toISOString() : null,
    last_ts: timestamps.length ? new Date(timestamps[timestamps.length - 1]).toISOString() : null,
  };
}

export async function runArchiveTopUp(
  store: TopUpStore,
  fetchBars: FetchBars,
  now = new Date(),
  bounds?: { from: number; to: number },
  fetchWithReceipt?: FetchBarsWithReceipt,
): Promise<TopUpSummary> {
  const nowMs = Math.floor(now.getTime() / 60_000) * 60_000;
  const lastTs = await store.lastCandleTs();
  if (!lastTs) throw new Error("The archive is empty. Load it before topping it up.");
  const lastSession = sessionDateOf(Date.parse(lastTs));
  const refreshFrom = sessionDateOf(nowMs - REFRESH_DAYS * DAY_MS);
  // The first session that opens entirely inside Yahoo's lookback.
  const earliest = addDays(sessionDateOf(nowMs - LOOKBACK_DAYS * DAY_MS), 1);
  const wanted = lastSession < refreshFrom ? lastSession : refreshFrom;
  const startSession = bounds ? sessionDateOf(bounds.from) : wanted < earliest ? earliest : wanted;
  const fetchStart = bounds?.from ?? sessionWindow(startSession).start;
  const fetchEnd = bounds?.to ?? nowMs;

  const jobId = await store.startJob(new Date(fetchStart).toISOString(), new Date(fetchEnd).toISOString(), bounds ? "repair" : "daily");
  const summary: TopUpSummary = { status: "success", bars: 0, job_id: jobId, sessions: [], skipped: [] };
  if (fetchWithReceipt) summary.attempts = [];
  if (!bounds && lastSession < earliest) summary.gap = { last_archived: lastTs, resumed_from_session: startSession };
  try {
    const current = await store.contractAsOf(startSession);
    if (!current) throw new Error(`No roll on record at or before ${startSession}`);
    const following = nextContract(current);
    const year = Number(startSession.slice(0, 4));
    const [continuous, currentBars, followingBars] = await Promise.all(
      [TOP_UP_SYMBOL, yahooContractTicker(current, year), yahooContractTicker(following, year)]
        .map((ticker) => fetchChunked(fetchBars, ticker, fetchStart, fetchEnd, fetchWithReceipt, summary.attempts)),
    );

    // Same contract check against the authoritative bars, where they overlap.
    const closes = new Map(continuous.map((bar) => [bar.time, bar.close]));
    const seam = (await store.databentoCloses(new Date(fetchStart).toISOString())).flatMap((row) => {
      const yahoo = closes.get(Date.parse(row.ts));
      return yahoo == null ? [] : [row.close - yahoo];
    });
    if (seam.length >= MIN_COMMON_BARS && Math.abs(median(seam)) > TICK) {
      throw new Error(`Databento/Yahoo seam offset ${median(seam)} looks like a contract mismatch`);
    }

    const covered = await store.databentoSessions(startSession);
    let active = current;
    const continuousBySession = bySession(continuous);
    const currentSessions = bySession(currentBars);
    const followingSessions = bySession(followingBars);
    for (const date of enumerateSessions(fetchStart, fetchEnd)) {
      if (date < startSession || covered.has(date)) continue;
      const { start, end } = sessionWindow(date);
      if (end + SETTLE_MS > nowMs) {
        if (bounds) summary.skipped.push({ session_date: date, reason: "session has not settled" });
        continue;
      }
      const wholeSession = fetchStart <= start && fetchEnd >= end;
      const bars = continuousBySession.get(date) ?? [];
      let safeBars: Candle[] = [];
      let sessionContract = active;

      if (bars.length > 0) {
        let match: ContractMatch | null;
        try {
          match = matchContract(bars, currentSessions.get(date) ?? [], followingSessions.get(date) ?? []);
        } catch (error) {
          // One unidentifiable session must not stall every later session: the window
          // re-reads from the last archived session, so a job-level throw here repeats
          // forever. Skip it by name; the job lands partial and the receipt says why.
          summary.skipped.push({ session_date: date, reason: error instanceof Error ? error.message : String(error) });
          continue;
        }
        // Sparse windows can write the minutes independently corroborated by the active outright.
        const knownContract = match ? active : ((await store.contractAsOf(date)) ?? active);
        sessionContract = knownContract;
        const identifiable = match ?? (() => {
          const reference = knownContract === active ? (active === current ? currentSessions.get(date) : followingSessions.get(date)) : undefined;
          const refCloses = new Map(reference?.map((bar) => [bar.time, bar.close]));
          const exactBars = bars.filter((bar) => Math.abs((refCloses.get(bar.time) ?? NaN) - bar.close) <= TICK);
          if (!exactBars.length) return null;
          return { selected: active === following ? "following" as const : "current" as const,
            common_bars: exactBars.length, median_abs_error: 0, spread: null, corroboratedTimes: new Set(exactBars.map((bar) => bar.time)) };
        })();
        if (!identifiable) {
          summary.skipped.push({ session_date: date, reason: `contract could not be corroborated from session context (${bars.length} bars)` });
          if (!wholeSession) continue;
        } else {
          const contract: string = identifiable.selected === "following" ? following : current;
          if (contract !== active && (!wholeSession || active !== current || contract !== following || identifiable.spread == null)) {
            summary.skipped.push({ session_date: date, reason: "contract roll lacks sufficient overlap to record its spread" });
            if (!wholeSession) continue;
          } else {
            if (contract !== active) {
              await store.upsertRoll({
                symbol: TOP_UP_SYMBOL, session_date: date, from_contract: active, to_contract: contract,
                spread: identifiable.spread!, source: "yahoo_finance", evidence: { ...identifiable },
              });
              active = contract;
            }
            sessionContract = contract;
            const corroboratedTimes = (identifiable as ContractMatch & { corroboratedTimes?: Set<number> }).corroboratedTimes;
            safeBars = bars.filter(({ time, open, high, low, close }) =>
              (!corroboratedTimes || corroboratedTimes.has(time)) &&
              [open, high, low, close].every(Number.isFinite) &&
              low <= Math.min(open, close) && high >= Math.max(open, close),
            );
            if (!safeBars.length) {
              summary.skipped.push({ session_date: date, reason: "no valid corroborated candles" });
              if (!wholeSession) continue;
            }
          }
        }
      } else {
        sessionContract = (await store.contractAsOf(date)) ?? active;
      }

      if (safeBars.length > 0) {
        await store.upsertCandles(safeBars.map((bar) => ({
          symbol: TOP_UP_SYMBOL, timeframe: "1m", ts: new Date(bar.time).toISOString(),
          open: bar.open, high: bar.high, low: bar.low, close: bar.close,
          volume: Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
          source: "yahoo_finance",
        })));
        summary.bars += safeBars.length;
      }

      const storedBars = (await store.readStoredSessionBars?.(TOP_UP_SYMBOL, "1m", date)) ?? [];
      const reconciled = reconcileSessionCoverage(Math.max(start, fetchStart), Math.min(end, fetchEnd), storedBars, safeBars);
      if (wholeSession) {
        await store.upsertCoverage(date, reconciled.expected, reconciled.timestamps, reconciled.source);
      }
      summary.sessions.push({
        session_date: date,
        bars: reconciled.timestamps.length,
        expected_bars: reconciled.expected.length,
        contract: sessionContract,
        missing_ranges: reconciled.missingRanges,
        source_gap_ranges: reconciled.sourceGapRanges,
        unexpected_missing_ranges: reconciled.unexpectedMissingRanges,
        status: reconciled.status,
        source: reconciled.source,
        first_ts: reconciled.first_ts,
        last_ts: reconciled.last_ts,
      });
    }
    if (summary.skipped.length || summary.gap || summary.sessions.some((session) => session.status !== "complete")) summary.status = "partial";
    await store.finishJob(jobId, { status: summary.status, bars: summary.bars, result: { ...summary } });
    return summary;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await store.finishJob(jobId, { status: "failed", bars: summary.bars, result: { ...summary }, error: message.slice(0, 2000) });
    throw error;
  }
}

function expectedSessionMinutes(start: number, end: number): number[] {
  const minutes: number[] = [];
  for (let ts = start; ts < end; ts += 60_000) minutes.push(ts);
  return minutes;
}

export function calculateMissingRanges(expected: number[], received: number[]): string[] {
  const actual = new Set(received);
  const missing = expected.filter((ts) => !actual.has(ts));
  const ranges: string[] = [];
  for (let i = 0; i < missing.length;) {
    let j = i + 1;
    while (j < missing.length && missing[j] === missing[j - 1] + 60_000) j += 1;
    ranges.push(`${new Date(missing[i]).toISOString()}/${new Date(missing[j - 1] + 60_000).toISOString()}`);
    i = j;
  }
  return ranges;
}
