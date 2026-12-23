// Data-health receipt: readArchiveStatus is what /api/market-data/status, the
// ArchiveStatusCard, and agent session/state report as archive health. These
// tests pin every state through the fake-client seam with synthetic rows only;
// no live Supabase read happens here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyArchiveFailure, readArchiveStatus } from "../market-data/archive.ts";

// Wed 2026-12-16 10:00 ET: session date 2026-12-16, so the five recent
// regular sessions checked are 12-15, 12-14, 12-11, 12-10, 12-09.
const NOW_MS = Date.parse("2026-12-16T15:00:00.000Z");
const RECENT = ["2026-12-15", "2026-12-14", "2026-12-11", "2026-12-10", "2026-12-09"];

type Row = Record<string, unknown>;
type TableResult = { data: Row[] | null; error: { message: string } | null };

function fakeClient(tables: Partial<Record<string, TableResult>>, seen?: string[]) {
  return {
    from(table: string) {
      seen?.push(table);
      const result = tables[table] ?? { data: [], error: null };
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        range: () => query,
        then: <TResult1 = TableResult, TResult2 = never>(
          onfulfilled?: ((value: TableResult) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ): Promise<TResult1 | TResult2> => Promise.resolve(result).then(onfulfilled, onrejected),
      };
      return { select: () => query };
    },
  };
}

const complete = (dates: string[]): TableResult => ({
  data: dates.map((session_date) => ({ session_date, status: "complete" })),
  error: null,
});
const job = (status: string): TableResult => ({
  data: [{ status, started_at: "2026-12-16T01:00:00.000Z", finished_at: "2026-12-16T01:05:00.000Z", bars_upserted: 390 }],
  error: null,
});
const newest: TableResult = { data: [{ ts: "2026-12-15T21:59:00.000Z" }], error: null };

test("no client is server_unconfigured, never a health conclusion", async () => {
  const status = await readArchiveStatus("MES=F", NOW_MS, { client: null });
  assert.equal(status.state, "server_unconfigured");
  assert.equal(status.available, false);
  assert.equal(status.newestBarIso, null);
  assert.equal(status.lastJob, null);
  assert.equal(status.warning, null);
});

test("any query error is query_failed with no archive conclusion", async () => {
  for (const failing of ["mogmine_market_coverage", "mogmine_market_archive_jobs", "mogmine_market_candles"]) {
    const tables: Record<string, TableResult> = {
      mogmine_market_coverage: complete(RECENT),
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    };
    tables[failing] = { data: null, error: { message: "boom" } };
    const status = await readArchiveStatus("MES=F", NOW_MS, { client: fakeClient(tables) });
    assert.equal(status.state, "query_failed", failing);
    assert.equal(status.available, false, failing);
    assert.match(status.warning ?? "", /could not be read/);
  }
});

test("a throwing client is query_failed, not an exception to the caller", async () => {
  const client = { from() { throw new Error("connection reset"); } };
  const status = await readArchiveStatus("MES=F", NOW_MS, { client });
  assert.equal(status.state, "query_failed");
  assert.equal(status.available, false);
});

test("connected but no candles or coverage is empty_archive, job or not", async () => {
  for (const jobs of [job("succeeded"), { data: [], error: null }]) {
    const status = await readArchiveStatus("MES=F", NOW_MS, {
      client: fakeClient({ mogmine_market_archive_jobs: jobs }),
    });
    assert.equal(status.state, "empty_archive");
    assert.equal(status.available, true);
    assert.equal(status.coveredSessions, 0);
  }
});

test("archive data with no recorded job is no_archive_job", async () => {
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({ mogmine_market_coverage: complete(RECENT), mogmine_market_candles: newest }),
  });
  assert.equal(status.state, "no_archive_job");
  assert.match(status.warning ?? "", /no archive job/);
  assert.equal(status.newestBarIso, "2026-12-15T21:59:00.000Z");
});

test("a failed latest job outranks otherwise-complete coverage", async () => {
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: complete(RECENT),
      mogmine_market_archive_jobs: job("failed"),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(status.state, "failed_job");
  assert.equal(status.lastJob?.status, "failed");
  assert.equal(status.lastJob?.bars_upserted, 390);
  assert.match(status.warning ?? "", /latest archive job failed/);
});

test("all five recent sessions complete is healthy", async () => {
  const seen: string[] = [];
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: complete([...RECENT, "2026-12-08"]),
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    }, seen),
  });
  assert.equal(status.state, "healthy");
  assert.equal(status.missingRecentSessions, 0);
  assert.equal(status.coveredSessions, 6);
  assert.equal(status.warning, null);
  // The receipt reads only mogmine_ objects in the shared project.
  assert.deepEqual(seen.sort(), ["mogmine_market_archive_jobs", "mogmine_market_candles", "mogmine_market_coverage"]);
});

test("exactly one missing recent session stays healthy but is still reported", async () => {
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: complete(RECENT.slice(1)),
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(status.state, "healthy");
  assert.equal(status.missingRecentSessions, 1);
  assert.equal(status.missingRecentSessionsProvisional, true);
  assert.deepEqual(status.missingRecentSessionDetails, [{ date: RECENT[0], status: null, expectedBars: null, receivedBars: null, missingRanges: null, seamOnlyMissing: null }]);
});

test("two or more missing recent sessions is attention, labelled provisional", async () => {
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: complete(RECENT.slice(2)),
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(status.state, "attention");
  assert.equal(status.missingRecentSessions, 2);
  assert.match(status.warning ?? "", /2 recent exchange sessions appear missing \(provisional/);
});

test("non-complete coverage rows do not count as covered", async () => {
  const coverage: TableResult = {
    data: [
      ...RECENT.slice(2).map((session_date) => ({ session_date, status: "complete" })),
      { session_date: RECENT[0], status: "partial" },
      { session_date: RECENT[1], status: "pending" },
      { session_date: RECENT[2], status: "complete" },
    ],
    error: null,
  };
  const status = await readArchiveStatus("MNQ=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: coverage,
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(status.symbol, "MNQ=F");
  assert.equal(status.state, "attention");
  assert.equal(status.missingRecentSessions, 2);
  assert.equal(status.coveredSessions, 3);
  assert.deepEqual(status.missingRecentSessionDetails, [
    { date: RECENT[0], status: "partial", expectedBars: null, receivedBars: null, missingRanges: null, seamOnlyMissing: null },
    { date: RECENT[1], status: "pending", expectedBars: null, receivedBars: null, missingRanges: null, seamOnlyMissing: null },
  ]);
});

test("a failed job reports its failure kind, never the raw error text", async () => {
  const failed = (last_error: string | null): TableResult => ({
    data: [{ status: "failed", started_at: "2026-12-16T23:32:55.000Z", finished_at: "2026-12-16T23:32:58.000Z", bars_upserted: 0, last_error }],
    error: null,
  });
  const cases: Array<[string, string]> = [
    ["Yahoo continuous series appears to switch contract inside one session (41 minority bars)", "contract_switch_inside_session"],
    ["Yahoo continuous series is more than one tick from both candidate contracts", "contract_mismatch"],
    ["Databento/Yahoo seam offset 12.5 looks like a contract mismatch", "databento_seam_offset"],
    ["No roll on record at or before 2026-12-15", "no_roll_on_record"],
    ["Unrecognised contract MESX6", "unrecognised_contract"],
    ["The archive is empty. Load it before topping it up.", "empty_archive"],
    ["Yahoo Finance returned 429", "yahoo_fetch_failed"],
    ["Archive candle upsert failed: duplicate key", "store_failed"],
    ["something nobody has seen before", "unknown"],
  ];
  for (const [lastError, kind] of cases) {
    const status = await readArchiveStatus("MES=F", NOW_MS, {
      client: fakeClient({
        mogmine_market_coverage: complete(RECENT),
        mogmine_market_archive_jobs: failed(lastError),
        mogmine_market_candles: newest,
      }),
    });
    assert.equal(status.state, "failed_job", lastError);
    assert.equal(status.lastJob?.errorKind, kind, lastError);
    assert.ok(!JSON.stringify(status).includes(lastError), "raw error text stays in the job row");
  }
  const noError = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: complete(RECENT),
      mogmine_market_archive_jobs: failed(null),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(noError.lastJob?.errorKind, null);
  assert.equal(classifyArchiveFailure(undefined), null);
  assert.equal(classifyArchiveFailure("   "), null);
});

test("partial details carry bar counts and name a seam-only hole versus an unexplained one", async () => {
  // 2026-12-15 seam: 23:59 ET (04:59Z) through 00:08 ET (05:08Z), range end exclusive.
  const seamRange = "2026-12-15T04:59:00.000Z/2026-12-15T05:09:00.000Z";
  const holeRange = "2026-12-14T15:00:00.000Z/2026-12-14T15:05:00.000Z";
  const coverage: TableResult = {
    data: [
      ...RECENT.slice(2).map((session_date) => ({ session_date, status: "complete" })),
      { session_date: RECENT[0], status: "partial", expected_bars: 1380, received_bars: 1370, missing_ranges: [seamRange] },
      { session_date: RECENT[1], status: "partial", expected_bars: 1380, received_bars: 1375, missing_ranges: [holeRange] },
    ],
    error: null,
  };
  const status = await readArchiveStatus("MES=F", NOW_MS, {
    client: fakeClient({
      mogmine_market_coverage: coverage,
      mogmine_market_archive_jobs: job("succeeded"),
      mogmine_market_candles: newest,
    }),
  });
  assert.equal(status.missingRecentSessions, 2);
  assert.deepEqual(status.missingRecentSessionDetails, [
    { date: RECENT[0], status: "partial", expectedBars: 1380, receivedBars: 1370, missingRanges: [seamRange], seamOnlyMissing: true },
    { date: RECENT[1], status: "partial", expectedBars: 1380, receivedBars: 1375, missingRanges: [holeRange], seamOnlyMissing: false },
  ]);
});
