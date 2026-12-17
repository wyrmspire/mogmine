import { test } from "node:test";
import assert from "node:assert/strict";
import { isAuthorizedCron } from "../market-data/cron-auth.ts";
import { parseMarketTopUpBody, runMarketTopUp } from "../agent/market-topup.ts";
import {
  calculateMissingRanges, isYahooSeamMinute, matchContract, nextContract, reconcileSessionCoverage, runArchiveTopUp,
  sessionDateOf, sessionWindow, yahooContractTicker,
  type ArchiveRow, type ArchiveSource, type FetchBars, type JobResult, type RollRow, type StoredSessionBar, type TopUpStore,
} from "../market-data/top-up.ts";
import type { Candle } from "../trades.ts";

const at = (iso: string) => Date.parse(iso);
const bars = (fromIso: string, count: number, price: number): Candle[] =>
  Array.from({ length: count }, (_, i) => ({
    time: at(fromIso) + i * 60_000, open: price, high: price, low: price, close: price, volume: 1,
  }));

const SOURCE_RANK: Record<ArchiveSource, number> = { yahoo_finance: 1, tradingview: 2, databento: 3 };

/** In-memory archive. Like the real table, it is keyed by timestamp and preserves higher-rank sources. */
function fakeStore(options: {
  last?: string;
  databento?: string[];
  stored?: Array<{ ts: string; source: ArchiveSource }>;
  omitReadStored?: boolean;
} = {}) {
  const rows = new Map<string, Omit<ArchiveRow, "source"> & { source: ArchiveSource }>();
  for (const item of options.stored ?? []) {
    rows.set(item.ts, {
      symbol: "MES=F", timeframe: "1m", ts: item.ts,
      open: 7000, high: 7000, low: 7000, close: 7000, volume: 1, source: item.source,
    });
  }
  const jobs: JobResult[] = [];
  const rolls: RollRow[] = [];
  const coverages: Array<{
    date: string; expected: number[]; received: number[]; source: ArchiveSource; status: "complete" | "partial" | "missing";
  }> = [];
  const store: TopUpStore = {
    lastCandleTs: async () => [...rows.keys()].sort().at(-1) ?? options.last ?? "2026-11-30T20:00:00.000Z",
    contractAsOf: async () => "MESZ6",
    databentoSessions: async () => new Set(options.databento ?? []),
    databentoCloses: async () => [],
    ...(options.omitReadStored ? {} : {
      readStoredSessionBars: async (_symbol, _timeframe, sessionDate) => {
        const { start, end } = sessionWindow(sessionDate);
        return [...rows.values()]
          .filter((row) => {
            const ms = Date.parse(row.ts);
            return ms >= start && ms < end;
          })
          .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
          .map((row) => ({ ts: row.ts, source: row.source }));
      },
    }),
    upsertCandles: async (batch) => {
      for (const row of batch) {
        const existing = rows.get(row.ts);
        if (existing && SOURCE_RANK[row.source] < SOURCE_RANK[existing.source]) continue;
        rows.set(row.ts, row);
      }
    },
    upsertCoverage: async (date, expected, received, source = "yahoo_finance") => {
      const timestamps = [...new Set(received)].sort((a, b) => a - b);
      const missing = calculateMissingRanges(expected, timestamps);
      const status = missing.length ? (timestamps.length > 0 ? "partial" : "missing") : "complete";
      coverages.push({ date, expected, received: timestamps, source, status });
    },
    upsertRoll: async (row) => { rolls.push(row); },
    startJob: async () => "job",
    finishJob: async (_id, result) => { jobs.push(result); },
  };
  return { store, rows, jobs, rolls, coverages };
}

/** Serves the given bars per ticker, inside the requested window. */
const feed = (series: Record<string, Candle[]>): FetchBars => async (ticker, from, to) =>
  (series[ticker] ?? []).filter((bar) => bar.time >= from.getTime() && bar.time <= to.getTime());

// Tue 2026-12-01 session (starts Mon 17:00 CST = 23:00 UTC). `NOW` is after its close.
const DEC1 = bars("2026-12-01T15:00:00Z", 60, 7000);
const NOW = new Date("2026-12-01T23:00:00Z");
const normal = { "MES=F": DEC1, "MESZ26.CME": DEC1, "MESH27.CME": DEC1.map((b) => ({ ...b, close: 7060 })) };

test("sessions follow the 17:00 Chicago boundary across DST", () => {
  assert.equal(sessionDateOf(at("2026-12-01T22:59:00Z")), "2026-12-01");
  assert.equal(sessionDateOf(at("2026-12-01T23:00:00Z")), "2026-12-02");
  assert.equal(sessionDateOf(at("2026-10-01T22:00:00Z")), "2026-10-02");
  assert.deepEqual(sessionWindow("2026-12-01"),
    { start: at("2026-11-30T23:00:00Z"), end: at("2026-12-01T22:00:00Z") });
});

test("contract codes roll over the year", () => {
  assert.equal(nextContract("MESZ6"), "MESH7");
  assert.equal(nextContract("MESH7"), "MESM7");
  assert.equal(yahooContractTicker("MESZ6", 2026), "MESZ26.CME");
  assert.equal(yahooContractTicker("MESH7", 2026), "MESH27.CME");
});

test("writes a full session, and a rerun adds no rows", async () => {
  const { store, rows, jobs } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const full = bars("2026-11-30T23:00:00Z", 1380, 7000);
  const fullFeed = feed({ "MES=F": full, "MESZ26.CME": full, "MESH27.CME": full.map((bar) => ({ ...bar, close: 7060 })) });
  const first = await runArchiveTopUp(store, fullFeed, NOW);
  assert.equal(first.status, "success");
  assert.equal(first.bars, 1380);
  assert.equal(first.sessions[0].status, "complete");
  await runArchiveTopUp(store, fullFeed, NOW);
  assert.equal(rows.size, 1380);
  assert.equal(jobs.length, 2);
});

test("never writes the session that is still trading", async () => {
  const live = bars("2026-12-01T23:30:00Z", 40, 7001);
  const all = [...DEC1, ...live];
  const { store, rows } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  await runArchiveTopUp(store, feed({ ...normal, "MES=F": all, "MESZ26.CME": all }), new Date("2026-12-02T01:00:00Z"));
  assert.equal(rows.size, 60);
});

test("leaves Databento sessions alone", async () => {
  const { store, rows } = fakeStore({ databento: ["2026-12-01"] });
  await runArchiveTopUp(store, feed(normal), NOW);
  assert.equal(rows.size, 0);
});

test("persists a thin session when its bars corroborate the known contract", async () => {
  const thin = DEC1.slice(0, 10);
  const { store, rows } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": thin, "MESZ26.CME": thin }), NOW);
  assert.equal(summary.status, "partial");
  assert.equal(summary.sessions[0].session_date, "2026-12-01");
  assert.equal(rows.size, 10);
});

test("persists a corroborated partial session and records exact missing minute ranges", async () => {
  const partial = DEC1.slice(10, 15);
  const { store, rows, coverages } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": partial, "MESZ26.CME": partial }), NOW);
  assert.equal(summary.bars, 5);
  assert.equal(summary.status, "partial");
  assert.equal(rows.size, 5);
  assert.equal(summary.sessions[0].status, "partial");
  assert.deepEqual(summary.sessions[0].missing_ranges, [
    "2026-11-30T23:00:00.000Z/2026-12-01T15:10:00.000Z",
    "2026-12-01T15:15:00.000Z/2026-12-01T22:00:00.000Z",
  ]);
  assert.equal(coverages[0].expected.length, 1380);
  assert.deepEqual(coverages[0].received, partial.map((bar) => bar.time));
});

test("a 211-bar Yahoo slice can be written successfully and still has partial coverage", async () => {
  const slice = bars("2026-11-27T14:30:00Z", 211, 7000);
  const { store, jobs } = fakeStore();
  const summary = await runArchiveTopUp(store, feed({
    "MES=F": slice, "MESZ26.CME": slice, "MESH27.CME": slice.map((bar) => ({ ...bar, close: 7060 })),
  }), NOW);
  assert.equal(summary.status, "partial");
  assert.equal(jobs[0].status, "partial");
  assert.equal(summary.sessions[0].expected_bars, 1380);
  assert.equal(summary.sessions[0].bars, 211);
  assert.equal(summary.sessions[0].missing_ranges[0], "2026-11-26T23:00:00.000Z/2026-11-27T14:30:00.000Z");
});

test("agent repair clamps days and refuses unbounded or price-bearing input", () => {
  const now = NOW.getTime();
  const valid = parseMarketTopUpBody({ days: 20, symbol: "MES=F" }, now);
  assert.ok(valid.ok);
  assert.equal(Date.parse(valid.value.to) - Date.parse(valid.value.from), 10 * 86_400_000);
  for (const input of [
    { days: 1.5 }, { days: 2, bars: [] }, { symbol: "MNQ" }, { timeframe: "5m" },
    { from: "2026-12-01T15:00:00Z" },
    { from: "2026-12-01T15:00:01Z", to: "2026-12-01T16:00:00Z" },
    { from: "2026-12-01T15:00:00Z", to: "2026-12-02T10:00:00Z" },
    { from: "2026-11-01T15:00:00Z", to: "2026-11-02T10:00:00Z" },
  ]) assert.equal(parseMarketTopUpBody(input, now).ok, false);
});

test("agent repair writes through the injected archive and preserves whole-session coverage", async () => {
  const { store, rows, coverages } = fakeStore();
  const from = "2026-12-01T15:05:00.000Z";
  const to = "2026-12-01T15:10:00.000Z";
  store.startJob = async (...args) => {
    assert.deepEqual(args, [from, to, "repair"]);
    return "repair-id";
  };
  const result = await runMarketTopUp(store, {
    getTickerCandles: (ticker, query) => feed(normal)(ticker, query.from, query.to),
  }, { symbol: "MES", timeframe: "1m", from, to }, NOW);
  assert.equal(result.job_id, "repair-id");
  assert.equal(rows.size, 5);
  assert.equal([...rows.keys()].at(-1), "2026-12-01T15:09:00.000Z");
  assert.equal(coverages.length, 0);
});

test("records a roll when the continuous series moves to the next contract", async () => {
  const next = bars("2026-12-01T15:00:00Z", 60, 7060);
  const { store, rolls } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": next, "MESZ26.CME": DEC1, "MESH27.CME": next }), NOW);
  assert.equal(summary.sessions[0].contract, "MESH7");
  assert.equal(rolls[0].from_contract, "MESZ6");
  assert.equal(rolls[0].spread, 60);
});

test("a clean switch inside one session writes the bars as printed and records the roll that session", async () => {
  const next = bars("2026-12-01T15:00:00Z", 60, 7060);
  const mixed = [...DEC1.slice(0, 30), ...next.slice(30)];
  const match = matchContract(mixed, DEC1, next);
  assert.equal(match?.selected, "following");
  assert.equal(match?.switch?.at, "2026-12-01T15:30:00.000Z");
  assert.equal(match?.switch?.current_bars, 30);
  assert.equal(match?.switch?.following_bars, 30);
  assert.equal(match?.spread, 60);
  const { store, rows, rolls } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": mixed, "MESZ26.CME": DEC1, "MESH27.CME": next }), NOW);
  assert.equal(rows.size, 60);
  assert.equal(summary.sessions[0].contract, "MESH7");
  assert.equal(rolls.length, 1);
  assert.equal(rolls[0].session_date, "2026-12-01");
  assert.equal(rolls[0].from_contract, "MESZ6");
  assert.equal(rolls[0].to_contract, "MESH7");
  assert.equal(rolls[0].spread, 60);
  assert.equal((rolls[0].evidence.switch as { at: string }).at, "2026-12-01T15:30:00.000Z");
  assert.equal(matchContract(DEC1.slice(0, 5), DEC1, next), null);
});

test("a messy interleaved switch skips that session by name and later sessions still land", async () => {
  const next = bars("2026-12-01T15:00:00Z", 60, 7060);
  const messy = DEC1.map((b, i) => (i % 2 ? next[i] : b));
  const dec2 = bars("2026-12-02T15:00:00Z", 60, 7060);
  const dec2Current = bars("2026-12-02T15:00:00Z", 60, 7000);
  const { store, rows, jobs, rolls } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({
    "MES=F": [...messy, ...dec2],
    "MESZ26.CME": [...DEC1, ...dec2Current],
    "MESH27.CME": [...next, ...dec2],
  }), new Date("2026-12-02T23:00:00Z"));
  assert.equal(summary.status, "partial");
  assert.equal(jobs[0].status, "partial");
  assert.equal(summary.skipped.length, 1);
  assert.equal(summary.skipped[0].session_date, "2026-12-01");
  assert.match(summary.skipped[0].reason, /switch contract inside one session/);
  assert.equal(rows.size, 60);
  assert.equal(rolls.length, 1);
  assert.equal(rolls[0].session_date, "2026-12-02");
});

test("a reverse switch inside one session is skipped, not written as a roll", async () => {
  const next = bars("2026-12-01T15:00:00Z", 60, 7060);
  const reversed = [...next.slice(0, 30), ...DEC1.slice(30)];
  const { store, rows, rolls } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": reversed, "MESZ26.CME": DEC1, "MESH27.CME": next }), NOW);
  assert.equal(rows.size, 0);
  assert.equal(rolls.length, 0);
  assert.equal(summary.skipped.length, 1);
  assert.match(summary.skipped[0].reason, /switch contract inside one session/);
});

test("a Yahoo failure writes nothing and fails the job", async () => {
  const { store, rows, jobs } = fakeStore();
  await assert.rejects(runArchiveTopUp(store, async () => { throw new Error("Yahoo Finance returned 500"); }, NOW), /500/);
  assert.equal(rows.size, 0);
  assert.equal(jobs[0].status, "failed");
});

test("reports a gap when the archive is older than Yahoo's lookback", async () => {
  const { store } = fakeStore({ last: "2026-09-01T15:00:00.000Z" });
  const summary = await runArchiveTopUp(store, feed(normal), NOW);
  assert.equal(summary.status, "partial");
  assert.equal(summary.gap?.resumed_from_session, "2026-11-04");
});

test("cron auth fails closed", () => {
  assert.equal(isAuthorizedCron("Bearer s3cret", "s3cret"), true);
  assert.equal(isAuthorizedCron("Bearer wrong", "s3cret"), false);
  assert.equal(isAuthorizedCron(null, "s3cret"), false);
  assert.equal(isAuthorizedCron("Bearer ", undefined), false);
  assert.equal(isAuthorizedCron("Bearer ", "  "), false);
});

test("mixed TradingView + Yahoo session reconciles bar count, timestamps, and keeps tradingview source", async () => {
  const tvBars = [
    ...bars("2026-11-30T23:00:00Z", 510, 7000),
    ...bars("2026-12-01T15:00:00Z", 1, 7000),
  ].map((bar) => ({ ts: new Date(bar.time).toISOString(), source: "tradingview" as const }));
  const { store, rows, coverages } = fakeStore({ databento: ["2026-11-27", "2026-11-30"], stored: tvBars });
  const summary = await runArchiveTopUp(store, feed(normal), NOW);
  assert.equal(summary.status, "partial");
  assert.equal(summary.bars, 60);
  assert.equal(summary.sessions.length, 1);
  assert.equal(summary.sessions[0].bars, 570);
  assert.equal(summary.sessions[0].first_ts, "2026-11-30T23:00:00.000Z");
  assert.equal(summary.sessions[0].last_ts, "2026-12-01T15:59:00.000Z");
  assert.equal(summary.sessions[0].source, "tradingview");
  assert.equal(summary.sessions[0].status, "partial");
  assert.deepEqual(summary.sessions[0].missing_ranges, [
    "2026-12-01T07:30:00.000Z/2026-12-01T15:00:00.000Z",
    "2026-12-01T16:00:00.000Z/2026-12-01T22:00:00.000Z",
  ]);
  assert.equal(coverages[0].received.length, 570);
  assert.equal(coverages[0].source, "tradingview");
  assert.equal(coverages[0].status, "partial");
  assert.equal(rows.get("2026-12-01T15:00:00.000Z")?.source, "tradingview");
});

test("mixed TradingView + Yahoo union completes a full session with tradingview source", async () => {
  const tvBars = bars("2026-11-30T23:00:00Z", 510, 7000)
    .map((bar) => ({ ts: new Date(bar.time).toISOString(), source: "tradingview" as const }));
  const yahooRest = bars("2026-12-01T07:30:00Z", 870, 7000);
  const { store, coverages } = fakeStore({ databento: ["2026-11-27", "2026-11-30"], stored: tvBars });
  const summary = await runArchiveTopUp(store, feed({
    "MES=F": yahooRest,
    "MESZ26.CME": yahooRest,
    "MESH27.CME": yahooRest.map((bar) => ({ ...bar, close: 7060 })),
  }), NOW);
  assert.equal(summary.status, "success");
  assert.equal(summary.bars, 870);
  assert.equal(summary.sessions[0].bars, 1380);
  assert.equal(summary.sessions[0].status, "complete");
  assert.deepEqual(summary.sessions[0].missing_ranges, []);
  assert.equal(summary.sessions[0].source, "tradingview");
  assert.equal(coverages[0].status, "complete");
  assert.equal(coverages[0].source, "tradingview");
});

test("absent Yahoo regular session records explicit missing coverage without failing or writing weekends", async () => {
  const dec1Full = bars("2026-11-30T23:00:00Z", 1380, 7000);
  const { store, jobs, coverages } = fakeStore({ databento: ["2026-11-27"] });
  const summary = await runArchiveTopUp(store, feed({
    "MES=F": dec1Full,
    "MESZ26.CME": dec1Full,
    "MESH27.CME": dec1Full.map((bar) => ({ ...bar, close: 7060 })),
  }), NOW);
  assert.equal(summary.status, "partial");
  assert.equal(jobs[0].status, "partial");
  assert.deepEqual(coverages.map((c) => c.date), ["2026-11-30", "2026-12-01"]);
  assert.equal(coverages[0].expected.length, 1380);
  assert.deepEqual(coverages[0].received, []);
  assert.equal(coverages[0].status, "missing");
  assert.equal(coverages[0].source, "yahoo_finance");
  assert.equal(summary.sessions[0].session_date, "2026-11-30");
  assert.equal(summary.sessions[0].bars, 0);
  assert.equal(summary.sessions[0].first_ts, null);
  assert.equal(summary.sessions[0].last_ts, null);
  assert.equal(summary.sessions[0].status, "missing");
  assert.deepEqual(summary.sessions[0].missing_ranges, ["2026-11-29T23:00:00.000Z/2026-11-30T22:00:00.000Z"]);
});

test("absent Yahoo regular session preserves existing TradingView bars", async () => {
  const tvMon = bars("2026-11-29T23:00:00Z", 120, 7000)
    .map((bar) => ({ ts: new Date(bar.time).toISOString(), source: "tradingview" as const }));
  const { store, coverages } = fakeStore({ databento: ["2026-11-27"], stored: tvMon });
  const summary = await runArchiveTopUp(store, feed(normal), NOW);
  assert.equal(summary.sessions[0].session_date, "2026-11-30");
  assert.equal(summary.sessions[0].bars, 120);
  assert.equal(summary.sessions[0].first_ts, "2026-11-29T23:00:00.000Z");
  assert.equal(summary.sessions[0].last_ts, "2026-11-30T00:59:00.000Z");
  assert.equal(summary.sessions[0].source, "tradingview");
  assert.equal(summary.sessions[0].status, "partial");
  assert.equal(coverages[0].received.length, 120);
  assert.equal(coverages[0].source, "tradingview");
  assert.equal(coverages[0].status, "partial");
});

test("Databento-covered session is never overwritten or downgraded", async () => {
  const monBars = bars("2026-11-30T15:00:00Z", 60, 7000);
  const { store, rows, coverages } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  await runArchiveTopUp(store, feed({
    "MES=F": [...monBars, ...DEC1],
    "MESZ26.CME": [...monBars, ...DEC1],
    "MESH27.CME": [...monBars, ...DEC1].map((bar) => ({ ...bar, close: 7060 })),
  }), NOW);
  assert.deepEqual(coverages.map((c) => c.date), ["2026-12-01"]);
  assert.equal(rows.has("2026-11-30T15:00:00.000Z"), false);

  const dbStored = bars("2026-11-29T23:00:00Z", 100, 7000)
    .map((bar) => ({ ts: new Date(bar.time).toISOString(), source: "databento" as const }));
  const second = fakeStore({ databento: ["2026-11-27"], stored: dbStored });
  const summary = await runArchiveTopUp(second.store, feed({
    "MES=F": [...monBars, ...DEC1],
    "MESZ26.CME": [...monBars, ...DEC1],
    "MESH27.CME": [...monBars, ...DEC1].map((bar) => ({ ...bar, close: 7060 })),
  }), NOW);
  assert.equal(summary.sessions[0].session_date, "2026-11-30");
  assert.equal(summary.sessions[0].source, "databento");
  assert.equal(summary.sessions[0].bars, 160);
  assert.equal(second.coverages[0].source, "databento");
});

test("custom TopUpStore omitting readStoredSessionBars keeps working", async () => {
  const { store, coverages } = fakeStore({ databento: ["2026-11-27", "2026-11-30"], omitReadStored: true });
  const summary = await runArchiveTopUp(store, feed(normal), NOW);
  assert.equal(summary.bars, 60);
  assert.equal(coverages[0].received.length, 60);
  assert.equal(coverages[0].source, "yahoo_finance");
});

test("the Yahoo seam is the ET day seam in both EST and EDT", () => {
  // EST (December): the seam sits at 04:59Z and 05:00-05:08Z.
  assert.equal(isYahooSeamMinute(at("2026-12-03T04:59:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-12-03T05:00:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-12-03T05:08:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-12-03T05:09:00Z")), false);
  assert.equal(isYahooSeamMinute(at("2026-12-03T04:58:00Z")), false);
  // EDT (July): the seam moves with ET wall time, to 03:59Z and 04:00-04:08Z.
  assert.equal(isYahooSeamMinute(at("2026-07-01T03:59:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-07-01T04:00:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-07-01T04:08:00Z")), true);
  assert.equal(isYahooSeamMinute(at("2026-07-01T04:09:00Z")), false);
  assert.equal(isYahooSeamMinute(at("2026-12-03T15:00:00Z")), false);
});

const storedExcept = (sessionDate: string, missingStarts: string[], missingCount: number): StoredSessionBar[] => {
  const missing = new Set(missingStarts.flatMap((iso) =>
    Array.from({ length: missingCount }, (_, i) => Date.parse(iso) + i * 60_000)));
  const { start, end } = sessionWindow(sessionDate);
  const stored: StoredSessionBar[] = [];
  for (let ts = start; ts < end; ts += 60_000) {
    if (!missing.has(ts)) stored.push({ ts: new Date(ts).toISOString(), source: "yahoo_finance" });
  }
  return stored;
};

test("reconcile names a seam-only hole as a source gap and keeps the session partial", () => {
  const { start, end } = sessionWindow("2026-12-03");
  const result = reconcileSessionCoverage(start, end, storedExcept("2026-12-03", ["2026-12-03T04:59:00Z"], 10), []);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.missingRanges, ["2026-12-03T04:59:00.000Z/2026-12-03T05:09:00.000Z"]);
  assert.deepEqual(result.sourceGapRanges, result.missingRanges);
  assert.deepEqual(result.unexpectedMissingRanges, []);
});

test("reconcile separates a non-seam hole from the source gap", () => {
  const { start, end } = sessionWindow("2026-12-03");
  const stored = storedExcept("2026-12-03", ["2026-12-03T04:59:00Z"], 10)
    .filter((bar) => {
      const ms = Date.parse(bar.ts);
      return ms < Date.parse("2026-12-03T09:04:00Z") || ms >= Date.parse("2026-12-03T09:08:00Z");
    });
  const result = reconcileSessionCoverage(start, end, stored, []);
  assert.deepEqual(result.sourceGapRanges, ["2026-12-03T04:59:00.000Z/2026-12-03T05:09:00.000Z"]);
  assert.deepEqual(result.unexpectedMissingRanges, ["2026-12-03T09:04:00.000Z/2026-12-03T09:08:00.000Z"]);
});

test("a session missing only the Yahoo seam reports source_gap_ranges, not an unexplained hole", async () => {
  const seamStart = at("2026-12-01T04:59:00Z");
  const full = bars("2026-11-30T23:00:00Z", 1380, 7000)
    .filter((bar) => bar.time < seamStart || bar.time >= seamStart + 10 * 60_000);
  const { store } = fakeStore({ databento: ["2026-11-27", "2026-11-30"] });
  const summary = await runArchiveTopUp(store, feed({ "MES=F": full, "MESZ26.CME": full }), NOW);
  const session = summary.sessions.find((entry) => entry.session_date === "2026-12-01");
  assert.ok(session);
  assert.equal(session.status, "partial");
  assert.deepEqual(session.missing_ranges, ["2026-12-01T04:59:00.000Z/2026-12-01T05:09:00.000Z"]);
  assert.deepEqual(session.source_gap_ranges, session.missing_ranges);
  assert.deepEqual(session.unexpected_missing_ranges, []);
});
