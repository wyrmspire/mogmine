// MM-W16 C: opt-in trade excursions (`GET /api/v1/records/trades/{id}?include=excursions`).
// Computes MAE/MFE on read with `excursions()` (lib/trades.ts) over bars from `loadAgentCandles`
// (lib/agent/candles.ts). Never stored, never fails the trade read, and never reads bars past a
// linked Practice pass's replay cursor.
import { canonicalSymbol, excursions, specFor, tickDecimals, TIMEFRAME_MINUTES } from "../trades.ts";
import type { ExcursionBasis, ExcursionCoverage, TradeRecord } from "../trades.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { defaultCandleLoader, loadAgentCandles, RANGE_CAP_MS } from "./candles.ts";
import type { CandleLoader, CandleTimeframe } from "./candles.ts";

export type { CandleLoader };

const MINUTE_MS = 60_000;

export interface TradeExcursionsComputed {
  mae_price: number;
  mfe_price: number;
  /** Favourable-positive excursion in points (<= 0; matches TradeDetail and Strategy Lab). */
  mae_points: number;
  /** Favourable-positive excursion in points (>= 0; matches TradeDetail and Strategy Lab). */
  mfe_points: number;
  coverage: ExcursionCoverage;
  /** Seeding behind the values: always `entry` here (seeded from the recorded entry price only). */
  basis: ExcursionBasis;
  timeframe: CandleTimeframe;
  source: string;
  /** ISO close time of the last bar actually used — the effective measurement cutoff. */
  measured_through: string;
  /** Bars handed to the excursion measurement (inside bars only, entry bar excluded). */
  bars_used: number;
  /** Inside bars the loaded candle set expected in the measured window (its own coverage count). */
  bars_expected: number;
  /** Present only when a linked Practice pass's replay cursor bounded the request: the cursor time. */
  replay_cursor?: string;
  /** Present and true only for open trades, measured up to `now` (or the replay cursor). */
  open?: true;
}

export interface TradeExcursionsUnavailable {
  status: "unavailable";
  reason: string;
}

export type TradeExcursionsResult = TradeExcursionsComputed | TradeExcursionsUnavailable;

export interface TradeExcursionsOptions {
  loader?: CandleLoader;
  nowMs?: number;
}

function unavailable(reason: string): TradeExcursionsUnavailable {
  return { status: "unavailable", reason };
}

/** True when `include=excursions` (or a comma-separated list containing `excursions`) is present. */
export function parseIncludeExcursions(searchParams: URLSearchParams): boolean {
  return searchParams
    .getAll("include")
    .flatMap((value) => value.split(","))
    .map((part) => part.trim())
    .includes("excursions");
}

function roundPoints(value: number, symbol: string): number {
  const spec = specFor(symbol);
  const decimals = spec ? Math.max(tickDecimals(spec.tickSize), 4) : 4;
  const rounded = Number(value.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function pickTimeframe(holdMs: number): CandleTimeframe | null {
  if (holdMs <= RANGE_CAP_MS["1m"]) return "1m";
  if (holdMs <= RANGE_CAP_MS["5m"]) return "5m";
  return null;
}

/**
 * Compute opt-in MAE/MFE excursions for one trade record.
 * Never throws and never fails the trade read: missing bars, rate limits, unsupported symbols, or
 * unreadable Practice passes all resolve to `{ status: "unavailable", reason }`.
 */
export async function computeTradeExcursions(
  trade: TradeRecord,
  commands: JournalCommands,
  limitKey: string,
  options: TradeExcursionsOptions = {},
): Promise<TradeExcursionsResult> {
  try {
    const symbol = canonicalSymbol(trade.symbol);
    if (!symbol) return unavailable("unsupported_symbol");

    const entryMs = Date.parse(trade.entry_time);
    if (!Number.isFinite(entryMs) || !Number.isFinite(trade.entry_price)) {
      return unavailable("invalid_trade_window");
    }
    if (trade.direction !== "LONG" && trade.direction !== "SHORT") {
      return unavailable("invalid_trade_window");
    }

    const loader = options.loader ?? defaultCandleLoader();
    const nowMs = options.nowMs ?? loader.now();
    const open = trade.status === "open" || trade.exit_time == null;

    let rawEndMs: number;
    if (open) {
      rawEndMs = nowMs;
    } else {
      const exitMs = Date.parse(trade.exit_time!);
      if (!Number.isFinite(exitMs) || exitMs <= entryMs) {
        return unavailable("invalid_trade_window");
      }
      rawEndMs = exitMs;
    }

    // Practice replay cursor: fail closed if the linked pass cannot be read, and never request or
    // evaluate any bar that closes after `cursor_time`.
    let cursorMs: number | null = null;
    const passId = typeof trade.practice_session_id === "string" ? trade.practice_session_id.trim() : "";
    if (passId) {
      const pass = await commands.read("practice_sessions", passId);
      if (!pass.ok) return unavailable("practice_session_unavailable");
      const passRecord = pass.value.record;
      if (trade.account_id && passRecord.account_id && passRecord.account_id !== trade.account_id) {
        return unavailable("practice_session_mismatch");
      }
      cursorMs = Date.parse(passRecord.cursor_time);
      if (!Number.isFinite(cursorMs)) return unavailable("invalid_replay_cursor");
      if (cursorMs <= entryMs) return unavailable("before_replay_cursor");
    }

    const effectiveEndMs = cursorMs !== null ? Math.min(rawEndMs, cursorMs) : rawEndMs;
    if (effectiveEndMs <= entryMs) return unavailable("no_inside_bars");

    const timeframe = pickTimeframe(effectiveEndMs - entryMs);
    if (!timeframe) return unavailable("window_too_long");

    const barMinutes = TIMEFRAME_MINUTES[timeframe];
    const barMs = barMinutes * MINUTE_MS;
    const firstBarOpen = Math.floor(entryMs / barMs) * barMs + barMs;
    const lastBarClose = Math.floor(effectiveEndMs / barMs) * barMs;
    if (lastBarClose <= firstBarOpen) return unavailable("no_inside_bars");

    const loaded = await loadAgentCandles(
      loader,
      { symbol, timeframe, from: firstBarOpen, to: lastBarClose },
      limitKey,
    );
    if (!loaded.ok) {
      return unavailable(loaded.code === "rate_limited" ? "rate_limited" : "market_data_unavailable");
    }
    if (loaded.value.reason === "future") return unavailable("window_in_future");
    if (loaded.value.reason === "closed") return unavailable("market_closed");

    // Belt-and-suspenders filter: keep only bars strictly after entry that closed by effectiveEndMs.
    const bars = loaded.value.bars.filter(
      (bar) => bar.time >= firstBarOpen && bar.time + barMs <= effectiveEndMs,
    );
    if (bars.length === 0) return unavailable("no_bars");

    const measured = excursions(
      {
        direction: trade.direction,
        entry_time: trade.entry_time,
        exit_time: new Date(effectiveEndMs).toISOString(),
        entry_price: trade.entry_price,
        symbol,
      },
      bars,
      barMinutes,
    );
    if (!measured) return unavailable("no_inside_bars");

    const clampedClosed = !open && cursorMs !== null && cursorMs < rawEndMs;
    const coverage: ExcursionCoverage = clampedClosed ? "partial" : measured.coverage;
    const sign = trade.direction === "LONG" ? 1 : -1;

    // Measurement provenance (W19): the numbers above are reproducible only with the exact window
    // that produced them, so report it — the last used bar's close, how many bars were used vs how
    // many the candle set expected in the window, and the replay boundary when one bounded us.
    let lastUsedBarCloseMs = 0;
    for (const bar of bars) lastUsedBarCloseMs = Math.max(lastUsedBarCloseMs, bar.time + barMs);

    return {
      mae_price: measured.maePrice,
      mfe_price: measured.mfePrice,
      mae_points: roundPoints((measured.maePrice - trade.entry_price) * sign, symbol),
      mfe_points: roundPoints((measured.mfePrice - trade.entry_price) * sign, symbol),
      coverage,
      basis: measured.basis,
      timeframe,
      source: loaded.value.provider,
      measured_through: new Date(lastUsedBarCloseMs).toISOString(),
      bars_used: bars.length,
      bars_expected: loaded.value.coverage.expected,
      ...(cursorMs !== null ? { replay_cursor: new Date(cursorMs).toISOString() } : {}),
      ...(open ? { open: true as const } : {}),
    };
  } catch {
    return unavailable("market_data_unavailable");
  }
}
