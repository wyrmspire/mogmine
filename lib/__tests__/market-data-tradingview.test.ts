import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeTradingViewSessionCoverage,
  expectedTradingViewSessionMinutes,
  handleTradingViewWebhook,
  isAuthorizedTradingView,
  parseTradingViewBar,
  redactTradingViewSecrets,
  redactTradingViewUrl,
  tradingViewSessionWindow,
  type TradingViewBar,
  type TradingViewCoverageRow,
  type TradingViewWriter,
} from "../market-data/tradingview.ts";

const payload = {
  confirmed: true, timeframe: "1m", symbol: "MES=F", tickerid: "CME_MINI:MES1!",
  bar_open_ms: Date.parse("2026-11-27T15:30:00.000Z"), bar_open_iso: "2026-11-27T15:30:00.000Z",
  open: 6000, high: 6002, low: 5999.75, close: 6001, volume: 42,
};
const now = payload.bar_open_ms + 60_000;

test("accepts only a strict confirmed one-minute supported candle", () => {
  assert.deepEqual(parseTradingViewBar(payload, now), {
    symbol: "MES=F", timeframe: "1m", ts: payload.bar_open_iso,
    open: 6000, high: 6002, low: 5999.75, close: 6001, volume: 42, source: "tradingview",
  });
  for (const invalid of [
    { ...payload, confirmed: false }, { ...payload, timeframe: "5m" },
    { ...payload, tickerid: "CME_MINI:ES1!" }, { ...payload, bar_open_iso: "2026-11-27T15:31:00.000Z" },
    { ...payload, high: 5999 }, { ...payload, volume: -1 }, { ...payload, close: Number.NaN },
    { ...payload, volume: null }, { ...payload, source: "databento" },
  ]) assert.equal(parseTradingViewBar(invalid, now), null);
  assert.equal(parseTradingViewBar(payload, now - 1), null);
  assert.equal(parseTradingViewBar(payload, now + 16 * 60_000), null);
  assert.equal(parseTradingViewBar({ ...payload, volume: 0, symbol: "MES1!", bar_open_iso: "2026-11-27T15:30:00Z" }, now)?.symbol, "MES=F");
});

test("auth fails closed and compares exact bearer credential", () => {
  assert.equal(isAuthorizedTradingView("Bearer secret", "secret"), true);
  assert.equal(isAuthorizedTradingView("Bearer wrong", "secret"), false);
  assert.equal(isAuthorizedTradingView(null, "secret"), false);
  assert.equal(isAuthorizedTradingView("Bearer secret", " "), false);
});

test("receiver rejects unauthenticated and invalid requests before writing", async () => {
  let writes = 0;
  const writer: TradingViewWriter = { upsertTradingViewBar: async () => { writes += 1; } };
  const unauthorized = await handleTradingViewWebhook(new Request("http://localhost", { method: "POST", body: JSON.stringify(payload) }), () => {
    assert.fail("unauthenticated requests must not open the archive");
  }, "secret", now);
  assert.equal(unauthorized.status, 401);
  const invalid = await handleTradingViewWebhook(new Request("http://localhost", { method: "POST", headers: { authorization: "Bearer secret" }, body: "{}" }), () => writer, "secret", now);
  assert.equal(invalid.status, 400);
  assert.equal(writes, 0);
});

test("retries send the same canonical key and source for idempotent upserts", async () => {
  const rows: unknown[] = [];
  const writer: TradingViewWriter = { upsertTradingViewBar: async (bar) => { rows.push(bar); } };
  const request = (url: string, headers?: HeadersInit) => new Request(url, { method: "POST", headers, body: JSON.stringify(payload) });
  assert.equal((await handleTradingViewWebhook(request("https://localhost/?secret=secret"), () => writer, "secret", now)).status, 200);
  assert.equal((await handleTradingViewWebhook(request("https://localhost", { authorization: "Bearer secret" }), () => writer, "secret", now)).status, 200);
  assert.equal((await handleTradingViewWebhook(request("https://localhost/?secret=secret&secret=secret"), () => writer, "secret", now)).status, 401);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], rows[1]);
});

test("archive migration extends the candle source constraint and preserves higher-ranked writes", () => {
  const migration = (name: string) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
  const existing = migration("20261126081228_mogmine_market_source_precedence_and_rolls.sql");
  assert.match(existing, /before update on public\.mogmine_market_candles\s+for each row execute function public\.mogmine_preserve_databento_candle\(\)/);
  const next = migration("20261128141045_add_tradingview_market_source.sql");
  assert.match(next, /add constraint mogmine_market_candles_source_check\s+check \(source in \('databento', 'tradingview', 'yahoo_finance'\)\)/);
  for (const row of ["old", "new"]) {
    assert.ok(next.includes(`case ${row}.source when 'databento' then 3 when 'tradingview' then 2 else 1 end`));
  }
  assert.match(next, /if new_rank < old_rank then return null; end if/);
});

function createInMemoryArchiveWriter(seed?: {
  candles?: TradingViewBar[];
  coverage?: TradingViewCoverageRow[];
}) {
  const candles = new Map<string, TradingViewBar>();
  for (const bar of seed?.candles ?? []) candles.set(`${bar.symbol}|${bar.ts}`, bar);
  const coverage = new Map<string, TradingViewCoverageRow>();
  for (const row of seed?.coverage ?? []) coverage.set(`${row.symbol}|${row.session_date}`, row);

  const writer: TradingViewWriter = {
    async upsertTradingViewBar(bar) {
      candles.set(`${bar.symbol}|${bar.ts}`, bar);
    },
    async readSessionCoverageContext(symbol, sessionDate, bounds) {
      const fromMs = Date.parse(bounds.fromIso);
      const toMs = Date.parse(bounds.toIso);
      const candleTimestamps = [...candles.values()]
        .filter((bar) => bar.symbol === symbol && Date.parse(bar.ts) >= fromMs && Date.parse(bar.ts) < toMs)
        .map((bar) => bar.ts);
      return {
        candleTimestamps,
        existingCoverage: coverage.get(`${symbol}|${sessionDate}`) ?? null,
      };
    },
    async upsertSessionCoverage(row) {
      const existing = coverage.get(`${row.symbol}|${row.session_date}`);
      if (existing?.source === "databento") return;
      coverage.set(`${row.symbol}|${row.session_date}`, row);
    },
  };
  return { writer, candles, coverage };
}

test("webhook ingest reconciles mogmine_market_coverage monotonically across bars and retries", async () => {
  const { writer, coverage } = createInMemoryArchiveWriter();
  const bar2Payload = {
    ...payload,
    bar_open_ms: payload.bar_open_ms + 60_000,
    bar_open_iso: "2026-11-27T15:31:00.000Z",
  };
  const bar2Now = bar2Payload.bar_open_ms + 60_000;
  const req = (body: unknown) =>
    new Request("https://localhost/api/v1/market/tradingview?secret=tv-secret", {
      method: "POST",
      body: JSON.stringify(body),
    });

  assert.equal((await handleTradingViewWebhook(req(payload), () => writer, "tv-secret", now)).status, 200);
  const firstRow = coverage.get("MES=F|2026-11-27");
  assert.ok(firstRow);
  assert.equal(firstRow.symbol, "MES=F");
  assert.equal(firstRow.timeframe, "1m");
  assert.equal(firstRow.session_date, "2026-11-27");
  assert.equal(firstRow.expected_bars, 1380);
  assert.equal(firstRow.received_bars, 1);
  assert.equal(firstRow.status, "partial");
  assert.equal(firstRow.source, "tradingview");
  assert.equal(firstRow.missing_ranges.length, 2);

  assert.equal((await handleTradingViewWebhook(req(bar2Payload), () => writer, "tv-secret", bar2Now)).status, 200);
  const secondRow = coverage.get("MES=F|2026-11-27");
  assert.ok(secondRow);
  assert.equal(secondRow.received_bars, 2);
  assert.equal(secondRow.status, "partial");
  assert.equal(secondRow.source, "tradingview");
  assert.deepEqual(secondRow.missing_ranges, [
    "2026-11-26T23:00:00.000Z/2026-11-27T15:30:00.000Z",
    "2026-11-27T15:32:00.000Z/2026-11-27T22:00:00.000Z",
  ]);

  // Idempotent retry of bar2 keeps received_bars at 2.
  assert.equal((await handleTradingViewWebhook(req(bar2Payload), () => writer, "tv-secret", bar2Now)).status, 200);
  assert.equal(coverage.get("MES=F|2026-11-27")?.received_bars, 2);

  // Summary reports barCount, firstTs, lastTs, and transitions to complete when all session minutes exist.
  const bar1 = parseTradingViewBar(payload, now)!;
  const bar2 = parseTradingViewBar(bar2Payload, bar2Now)!;
  const partialSummary = computeTradingViewSessionCoverage(
    bar2,
    { candleTimestamps: [bar1.ts, bar2.ts], existingCoverage: null },
    bar2Now,
  );
  assert.equal(partialSummary.barCount, 2);
  assert.equal(partialSummary.firstTs, bar1.ts);
  assert.equal(partialSummary.lastTs, bar2.ts);

  const allMinutes = expectedTradingViewSessionMinutes("MES=F", tradingViewSessionWindow(bar1).sessionDate);
  assert.equal(allMinutes.length, 1380);
  const completeSummary = computeTradingViewSessionCoverage(
    bar1,
    { candleTimestamps: allMinutes, existingCoverage: { ...secondRow, source: "yahoo_finance" } },
    now,
  );
  assert.equal(completeSummary.row.status, "complete");
  assert.equal(completeSummary.row.received_bars, 1380);
  assert.deepEqual(completeSummary.row.missing_ranges, []);
  assert.equal(completeSummary.row.source, "tradingview");
});

test("coverage reconciliation preserves databento source precedence", async () => {
  const existingDatabento: TradingViewCoverageRow = {
    symbol: "MES=F",
    timeframe: "1m",
    session_date: "2026-11-27",
    expected_bars: 1380,
    received_bars: 1380,
    missing_ranges: [],
    status: "complete",
    source: "databento",
    updated_at: "2026-11-28T00:00:00.000Z",
  };
  let coverageUpserts = 0;
  const { writer, coverage } = createInMemoryArchiveWriter({ coverage: [existingDatabento] });
  const guardedWriter: TradingViewWriter = {
    upsertTradingViewBar: writer.upsertTradingViewBar,
    readSessionCoverageContext: writer.readSessionCoverageContext,
    async upsertSessionCoverage(row) {
      coverageUpserts += 1;
      await writer.upsertSessionCoverage?.(row);
    },
  };

  const res = await handleTradingViewWebhook(
    new Request("https://localhost/api/v1/market/tradingview?secret=tv-secret", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
    () => guardedWriter,
    "tv-secret",
    now,
  );
  assert.equal(res.status, 200);
  assert.equal(coverageUpserts, 0);
  assert.deepEqual(coverage.get("MES=F|2026-11-27"), existingDatabento);

  const bar = parseTradingViewBar(payload, now)!;
  const summary = computeTradingViewSessionCoverage(
    bar,
    { candleTimestamps: [bar.ts], existingCoverage: existingDatabento },
    now,
  );
  assert.equal(summary.preservedHigherSource, true);
  assert.equal(summary.row.source, "databento");
});

test("redactTradingViewUrl and redactTradingViewSecrets strip secrets, query strings, and bearer headers", () => {
  const secret = "tv_super_secret_987!@#";
  const encoded = encodeURIComponent(secret);
  assert.equal(
    redactTradingViewUrl(`https://user:pass@mogmine.app/api/v1/market/tradingview?secret=${encoded}&foo=1#hash`),
    "https://mogmine.app/api/v1/market/tradingview",
  );
  assert.equal(
    redactTradingViewUrl(`/api/v1/market/tradingview?secret=${encoded}`),
    "/api/v1/market/tradingview",
  );
  assert.equal(redactTradingViewUrl("not a url"), "[redacted-url]");

  const scrubbed = redactTradingViewSecrets(
    `POST https://mogmine.app/api/v1/market/tradingview?secret=${encoded} Authorization: Bearer ${secret} failed for ${secret}`,
    secret,
  );
  assert.equal(scrubbed.includes(secret), false);
  assert.equal(scrubbed.includes(encoded), false);
  assert.equal(scrubbed.includes("?secret="), false);
  assert.doesNotMatch(scrubbed, /Bearer\s+tv_super/i);
});

test("webhook responses across 200/400/401/413/500/503 never leak secret, ?secret=, Authorization, or req.url", async () => {
  const secret = "whsec_live_tv_token_42";
  const rawUrl = `https://mogmine.example.com/api/v1/market/tradingview?secret=${secret}&tag=leakcheck`;
  const { writer } = createInMemoryArchiveWriter();
  const throwingWriter: TradingViewWriter = {
    async upsertTradingViewBar() {
      throw new Error(`insert failed for ${rawUrl} Bearer ${secret}`);
    },
  };

  const cases: Array<{ expectedStatus: number; request: Request; factory: () => TradingViewWriter | null }> = [
    {
      expectedStatus: 200,
      request: new Request(rawUrl, { method: "POST", body: JSON.stringify(payload) }),
      factory: () => writer,
    },
    {
      expectedStatus: 400,
      request: new Request(rawUrl, { method: "POST", body: "{not-json" }),
      factory: () => writer,
    },
    {
      expectedStatus: 400,
      request: new Request(rawUrl, { method: "POST", body: JSON.stringify({ confirmed: false }) }),
      factory: () => writer,
    },
    {
      expectedStatus: 401,
      request: new Request(`https://mogmine.example.com/api/v1/market/tradingview?secret=wrong-${secret}`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        body: JSON.stringify(payload),
      }),
      factory: () => writer,
    },
    {
      expectedStatus: 413,
      request: new Request(rawUrl, {
        method: "POST",
        headers: { "content-length": "5000" },
        body: JSON.stringify(payload),
      }),
      factory: () => writer,
    },
    {
      expectedStatus: 500,
      request: new Request(rawUrl, { method: "POST", body: JSON.stringify(payload) }),
      factory: () => throwingWriter,
    },
    {
      expectedStatus: 503,
      request: new Request(rawUrl, { method: "POST", body: JSON.stringify(payload) }),
      factory: () => null,
    },
  ];

  for (const entry of cases) {
    const res = await handleTradingViewWebhook(entry.request, entry.factory, secret, now);
    assert.equal(res.status, entry.expectedStatus);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    assert.equal(text.includes(secret), false, `status ${entry.expectedStatus} leaked secret`);
    assert.equal(text.includes("?secret="), false, `status ${entry.expectedStatus} leaked ?secret=`);
    assert.equal(text.includes(rawUrl), false, `status ${entry.expectedStatus} leaked raw req.url`);
    assert.doesNotMatch(text, /Bearer\s+/i, `status ${entry.expectedStatus} leaked Bearer`);
  }

  const routeSource = readFileSync(new URL("../../app/api/v1/market/tradingview/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(routeSource, /console\.(log|info|warn|error)\([^)]*request\.url/);
  assert.match(routeSource, /Cache-Control/);
});
