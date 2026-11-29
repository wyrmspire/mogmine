// Server only. The Supabase side of the archive top-up. Uses the service-role key, which never leaves the server.
import { createClient } from "@supabase/supabase-js";
import {
  calculateMissingRanges, sessionWindow, TOP_UP_SYMBOL,
  type StoredSessionBar, type TopUpStore,
} from "./top-up.ts";
import type { TradingViewCoverageRow, TradingViewWriter } from "./tradingview.ts";

const BATCH = 1000;
const MAX_SESSION_PAGES = 10;

function check<T>(response: { data: T; error: { message: string } | null }, what: string): T {
  if (response.error) throw new Error(`Archive ${what} failed: ${response.error.message}`);
  return response.data;
}

/** `null` when the server has no Supabase URL or service-role key. */
export function createTopUpStore(): (TopUpStore & TradingViewWriter) | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const candles = () => db.from("mogmine_market_candles");

  return {
    async lastCandleTs() {
      const rows = check(await candles().select("ts").eq("symbol", TOP_UP_SYMBOL).eq("timeframe", "1m")
        .order("ts", { ascending: false }).limit(1), "latest-bar read");
      return rows?.[0]?.ts ?? null;
    },
    async contractAsOf(sessionDate) {
      const rows = check(await db.from("mogmine_market_rolls").select("to_contract").eq("symbol", TOP_UP_SYMBOL)
        .lte("session_date", sessionDate).order("session_date", { ascending: false }).limit(1), "roll read");
      return rows?.[0]?.to_contract ?? null;
    },
    async databentoSessions(fromSession) {
      const rows = check(await db.from("mogmine_market_coverage").select("session_date").eq("symbol", TOP_UP_SYMBOL)
        .eq("timeframe", "1m").eq("source", "databento").gte("session_date", fromSession), "coverage read");
      return new Set((rows ?? []).map((row) => String(row.session_date)));
    },
    async databentoCloses(fromIso) {
      const rows = check(await candles().select("ts,close").eq("symbol", TOP_UP_SYMBOL).eq("timeframe", "1m")
        .eq("source", "databento").gte("ts", fromIso).order("ts", { ascending: true }).limit(BATCH), "seam read");
      return (rows ?? []).map((row) => ({ ts: String(row.ts), close: Number(row.close) }));
    },
    async readStoredSessionBars(symbol, timeframe, sessionDate) {
      const { start, end } = sessionWindow(sessionDate);
      const fromIso = new Date(start).toISOString();
      const toIso = new Date(end).toISOString();
      const stored: StoredSessionBar[] = [];
      for (let page = 0; page < MAX_SESSION_PAGES; page += 1) {
        const offset = page * BATCH;
        const rows = check(await candles().select("ts,source")
          .eq("symbol", symbol).eq("timeframe", timeframe)
          .gte("ts", fromIso).lt("ts", toIso)
          .order("ts", { ascending: true }).range(offset, offset + BATCH - 1), "session-bars read");
        for (const row of rows ?? []) {
          const source = row.source;
          if (source === "databento" || source === "tradingview" || source === "yahoo_finance") {
            stored.push({ ts: String(row.ts), source });
          }
        }
        if (!rows || rows.length < BATCH) break;
      }
      return stored;
    },
    async upsertCandles(rows) {
      // The database trigger preserves higher-precedence rows, including concurrent writes.
      for (let i = 0; i < rows.length; i += BATCH) {
        check(await candles().upsert(rows.slice(i, i + BATCH), { onConflict: "symbol,timeframe,ts" }), "bar write");
      }
    },
    async upsertTradingViewBar(bar) {
      check(await candles().upsert(bar, { onConflict: "symbol,timeframe,ts" }), "TradingView bar write");
    },
    async readSessionCoverageContext(symbol, sessionDate, bounds) {
      const candleTimestamps: string[] = [];
      for (let page = 0; page < MAX_SESSION_PAGES; page += 1) {
        const offset = page * BATCH;
        const rows = check(await candles().select("ts")
          .eq("symbol", symbol).eq("timeframe", "1m")
          .gte("ts", bounds.fromIso).lt("ts", bounds.toIso)
          .order("ts", { ascending: true }).range(offset, offset + BATCH - 1), "TradingView coverage bars read");
        for (const row of rows ?? []) candleTimestamps.push(String(row.ts));
        if (!rows || rows.length < BATCH) break;
      }
      const existingRows = check(await db.from("mogmine_market_coverage")
        .select("symbol,timeframe,session_date,expected_bars,received_bars,missing_ranges,status,source,updated_at")
        .eq("symbol", symbol).eq("timeframe", "1m").eq("session_date", sessionDate).limit(1), "TradingView coverage read");
      const existing = existingRows?.[0] as TradingViewCoverageRow | undefined;
      return { candleTimestamps, existingCoverage: existing ?? null };
    },
    async upsertSessionCoverage(row) {
      check(await db.from("mogmine_market_coverage").upsert(row, { onConflict: "symbol,timeframe,session_date" }), "TradingView coverage write");
    },
    async upsertCoverage(sessionDate, expectedTimestamps, receivedTimestamps, source = "yahoo_finance") {
      const timestamps = [...new Set(receivedTimestamps)].sort((a, b) => a - b);
      const missingRanges = calculateMissingRanges(expectedTimestamps, timestamps);
      check(await db.from("mogmine_market_coverage").upsert({
        symbol: TOP_UP_SYMBOL, timeframe: "1m", session_date: sessionDate, expected_bars: expectedTimestamps.length,
        received_bars: timestamps.length, missing_ranges: missingRanges,
        status: missingRanges.length ? (timestamps.length > 0 ? "partial" : "missing") : "complete", source,
        updated_at: new Date().toISOString(),
      }, { onConflict: "symbol,timeframe,session_date" }), "coverage write");
    },
    async upsertRoll(row) {
      check(await db.from("mogmine_market_rolls").upsert(row, { onConflict: "symbol,session_date" }), "roll write");
    },
    async startJob(rangeFrom, rangeTo, kind = "daily") {
      const row = check(await db.from("mogmine_market_archive_jobs").insert({
        kind, source: "yahoo_finance", symbol: TOP_UP_SYMBOL, timeframe: "1m",
        range_from: rangeFrom, range_to: rangeTo, status: "started",
      }).select("id").single(), "job start");
      return String(row?.id);
    },
    async finishJob(id, { status, bars, result, error }) {
      check(await db.from("mogmine_market_archive_jobs").update({
        finished_at: new Date().toISOString(), status, bars_upserted: bars, result, last_error: error ?? null,
      }).eq("id", id), "job finish");
    },
  };
}
